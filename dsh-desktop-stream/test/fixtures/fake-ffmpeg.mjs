#!/usr/bin/env node

import * as fs from 'node:fs'

const argv = process.argv.slice(2)

function logLine(file, value) {
  try {
    fs.appendFileSync(file, `${JSON.stringify(value)}\n`)
  } catch {

  }
}

const argvLog = process.env.FAKE_FFMPEG_ARGV_LOG
if (argvLog !== undefined && argvLog !== '') logLine(argvLog, { pid: process.pid, argv })

function argValue(flag) {
  const index = argv.indexOf(flag)
  return index >= 0 ? argv[index + 1] : undefined
}

const fps = Math.min(60, Math.max(1, Number(process.env.FAKE_FFMPEG_FPS ?? argValue('-framerate') ?? 60) || 60))

const START = [0, 0, 0, 1]

const SPS = [0x67, 0x64, 0x00, 0x1e, 0xac, 0xb4, 0x05, 0x01, 0xed, 0x08, 0x00, 0x00, 0x03, 0x00, 0x30, 0x00, 0x00, 0x0b, 0x34, 0x78, 0xb1, 0x75]

const PPS = [0x68, 0xef, 0x0f, 0xcb]

const IDR = [0x65, 0x88, 0x84, 0x00, 0x0a, 0xfe, 0xf6, 0xc0]

const SLICE = [0x41, 0x9a, 0x00, 0x11, 0x00, 0x02, 0x00, 0x80]

function nal(bytes) {
  return Buffer.from([...START, ...bytes])
}

function frameBytes(index) {
  const keyframe = index % fps === 0
  if (!keyframe) return nal(SLICE)
  if (index === 0) return Buffer.concat([nal(SPS), nal(PPS), nal(IDR)])
  return nal(IDR)
}

const crashMarker = process.env.FAKE_FFMPEG_CRASH_ONCE
if (crashMarker !== undefined && crashMarker !== '') {
  if (!fs.existsSync(crashMarker)) {
    fs.writeFileSync(crashMarker, String(process.pid))

    process.stdout.write(frameBytes(0))
    setTimeout(() => { process.exit(1) }, 120)
  } else {
    emit()
  }
} else {
  emit()
}

function emit() {
  let index = 0
  const interval = setInterval(() => {
    try {
      process.stdout.write(frameBytes(index))
    } catch {

      clearInterval(interval)
      process.exit(0)
    }
    index += 1
  }, Math.max(4, Math.round(1000 / fps)))

  const exitAfter = Number(process.env.FAKE_FFMPEG_EXIT_AFTER_MS ?? 0)
  if (Number.isFinite(exitAfter) && exitAfter > 0) {
    setTimeout(() => { process.exit(3) }, exitAfter)
  }

  const stop = () => {
    clearInterval(interval)
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  process.stdout.on('error', stop)
}
