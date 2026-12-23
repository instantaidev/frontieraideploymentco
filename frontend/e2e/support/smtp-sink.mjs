// Minimal in-process SMTP sink for the e2e harness (no dependency). Speaks just
// enough RFC 5321 for nodemailer over plain TCP: EHLO/HELO, AUTH PLAIN/LOGIN
// (any credentials accepted, recorded only as present/missing), MAIL, RCPT, DATA,
// RSET, NOOP, QUIT. No STARTTLS is advertised, so the client stays on plain TCP
// (the backend allows that only in development, to local hosts).
//
// Modes (sink.mode):
//   'ok'     accept every message (250 after DATA)
//   'fail'   421 greeting, then close: a transient refusal before any message
//   'reject' accept the envelope, then 451 after DATA (transient, message not taken)
//   'close'  destroy the socket as soon as the client connects
//
// Every DATA payload that completes is parsed and pushed to sink.messages, also
// when it is then rejected ('reject'), with { accepted } telling them apart.
// sink.connections counts TCP connections (attempts) in every mode.

import net from 'node:net'

const unfoldHeaders = (raw) => {
  const out = []
  for (const line of raw.split(/\r\n/)) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1] += line.replace(/^[ \t]+/, ' ')
    else if (line) out.push(line)
  }
  return out.map((l) => {
    const i = l.indexOf(':')
    return { name: l.slice(0, i).trim().toLowerCase(), value: l.slice(i + 1).trim() }
  })
}

const decodeWords = (s) =>
  s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, _cs, enc, data) =>
    enc.toUpperCase() === 'B'
      ? Buffer.from(data, 'base64').toString('utf8')
      : Buffer.from(
          data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))),
          'latin1',
        ).toString('utf8'),
  )

const decodeBody = (body, cte) => {
  const enc = (cte || '7bit').toLowerCase()
  if (enc === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
  if (enc === 'quoted-printable') {
    const bytes = body
      .replace(/=\r\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    return Buffer.from(bytes, 'latin1').toString('utf8').replace(/\r\n/g, '\n')
  }
  return body.replace(/\r\n/g, '\n')
}

export function parseMessage(raw) {
  const split = raw.indexOf('\r\n\r\n')
  const head = split === -1 ? raw : raw.slice(0, split)
  const body = split === -1 ? '' : raw.slice(split + 4)
  const headers = unfoldHeaders(head)
  const all = (n) => headers.filter((h) => h.name === n).map((h) => decodeWords(h.value))
  const one = (n) => all(n)[0]
  return {
    headers, // [{name, value}] raw (encoded-words not decoded), in order
    headerNames: headers.map((h) => h.name),
    from: all('from'),
    to: all('to'),
    cc: all('cc'),
    bcc: all('bcc'),
    replyTo: all('reply-to'),
    subject: one('subject'),
    contentType: one('content-type'),
    messageId: one('message-id'),
    text: decodeBody(body, one('content-transfer-encoding')),
    raw,
  }
}

export async function startSmtpSink() {
  const sink = { mode: 'ok', messages: [], connections: 0, port: 0, server: null }

  const server = net.createServer((sock) => {
    sink.connections += 1
    if (sink.mode === 'close') return sock.destroy()
    sock.setEncoding('latin1') // byte-preserving; decoded per part later
    const send = (line) => sock.write(`${line}\r\n`)
    if (sink.mode === 'fail') {
      send('421 4.3.2 qa sink refusing service')
      return sock.end()
    }
    let buf = ''
    let inData = false
    let data = ''
    let authStep = null
    let env = { from: null, rcpt: [], auth: 'missing' }
    send('220 qa-sink ESMTP')

    const onLine = (line) => {
      if (inData) {
        if (line === '.') {
          inData = false
          const msg = { ...parseMessage(data), envelope: env, accepted: sink.mode !== 'reject' }
          sink.messages.push(msg)
          env = { from: null, rcpt: [], auth: env.auth }
          data = ''
          return send(msg.accepted ? `250 2.0.0 queued as qa-${sink.messages.length}` : '451 4.3.0 qa sink rejecting')
        }
        data += (line.startsWith('.') ? line.slice(1) : line) + '\r\n'
        return
      }
      if (authStep) {
        authStep = authStep === 'user' ? 'pass' : null
        if (authStep === 'pass') return send('334 UGFzc3dvcmQ6')
        env.auth = 'present'
        return send('235 2.7.0 ok')
      }
      const verb = line.slice(0, 4).toUpperCase()
      const arg = line.slice(5)
      if (verb === 'EHLO') return sock.write('250-qa-sink\r\n250-8BITMIME\r\n250-SMTPUTF8\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 10485760\r\n')
      if (verb === 'HELO') return send('250 qa-sink')
      if (verb === 'AUTH') {
        const [mech, initial] = arg.split(' ')
        if (/^PLAIN$/i.test(mech)) {
          if (initial) {
            env.auth = 'present'
            return send('235 2.7.0 ok')
          }
          authStep = 'pass' // next line is the credentials blob
          return send('334 ')
        }
        authStep = 'user'
        return send('334 VXNlcm5hbWU6')
      }
      if (verb === 'MAIL') {
        env.from = (arg.match(/<([^>]*)>/) || [])[1] ?? null
        return send('250 2.1.0 ok')
      }
      if (verb === 'RCPT') {
        env.rcpt.push((arg.match(/<([^>]*)>/) || [])[1] ?? '')
        return send('250 2.1.5 ok')
      }
      if (verb === 'DATA') {
        inData = true
        return send('354 end with <CRLF>.<CRLF>')
      }
      if (verb === 'RSET') {
        env = { from: null, rcpt: [], auth: env.auth }
        return send('250 2.0.0 ok')
      }
      if (verb === 'NOOP') return send('250 2.0.0 ok')
      if (verb === 'QUIT') {
        send('221 2.0.0 bye')
        return sock.end()
      }
      return send('502 5.5.2 not implemented')
    }

    sock.on('data', (chunk) => {
      buf += chunk
      let i
      while ((i = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 2)
        onLine(line)
      }
    })
    sock.on('error', () => {})
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  sink.port = server.address().port
  sink.server = server
  sink.close = () => new Promise((r) => server.close(() => r()))
  return sink
}
