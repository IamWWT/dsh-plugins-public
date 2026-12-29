#!/usr/bin/env node

import net from 'node:net'
import fs from 'node:fs'

const argv = process.argv.slice(2)

if (argv.includes('-opts')) {
  const table = process.env.FAKE_X11VNC_OPTS
    ?? '-display -rfbport -localhost -noipv6 -forever -shared -noxdamage -rfbauth -wait -defer -speeds -scale -viewonly -id -storepasswd'
  process.stdout.write(`x11vnc: fake server\n\nx11vnc options:\n  ${table}\n`)
  process.exit(0)
}

const storeIndex = argv.indexOf('-storepasswd')
if (storeIndex !== -1) {
  const password = argv[storeIndex + 1] ?? ''
  const file = argv[storeIndex + 2] ?? ''
  if (file === '') {
    console.error('fake-x11vnc: -storepasswd 需要文件名')
    process.exit(1)
  }
  fs.writeFileSync(file, `FAKE-RFBAUTH:${password}`, { mode: 0o600 })
  process.exit(0)
}

const log = process.env.FAKE_X11VNC_ARGV_LOG
if (log !== undefined && log !== '') {

  try {
    fs.appendFileSync(log, `${JSON.stringify(argv)}\n`)
  } catch {

  }
}

const portIndex = argv.indexOf('-rfbport')
const port = portIndex === -1 ? 0 : Number(argv[portIndex + 1])
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error('fake-x11vnc: 缺少 -rfbport')
  process.exit(2)
}

const crashAfter = Number(process.env.FAKE_X11VNC_CRASH_AFTER_MS ?? '0')
if (Number.isFinite(crashAfter) && crashAfter > 0) {
  setTimeout(() => { process.exit(3) }, crashAfter)
}

const server = net.createServer((socket) => {
  socket.on('error', () => undefined)
  socket.write('RFB 003.008\n')
  socket.on('data', (chunk) => { socket.write(chunk) })
})
server.listen(port, process.env.FAKE_X11VNC_BIND ?? '127.0.0.1', () => {
  const address = server.address()
  if (typeof address === 'object' && address !== null) {
    process.stdout.write(`fake-x11vnc listening 127.0.0.1:${address.port}\n`)
  }
})

process.on('SIGTERM', () => {
  try { server.close() } catch {  }
  process.exit(0)
})
