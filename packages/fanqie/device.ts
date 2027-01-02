import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { accessRequired } from './parsers'

const run = promisify(execFile)
const serial = 'emulator-5560'
const name = 'InkrailFanqie'
const suffix = process.platform === 'win32' ? '.exe' : ''
let owned: ChildProcess | undefined
let idle: ReturnType<typeof setTimeout> | undefined

// Keep both the SDK and its server local, including when a parent process
// has unrelated Android tooling configured for a remote device.
const local = () => Object.fromEntries(
  ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA']
    .filter(key => process.env[key]).map(key => [key, process.env[key]])
)

async function command(adb: string, args: string[], signal?: AbortSignal, timeout = 60_000) {
  signal?.throwIfAborted()
  const { stdout } = await run(adb, ['-s', serial, ...args], {
    signal, timeout, env: local(), windowsHide: true, maxBuffer: 512 * 1024, encoding: 'utf8'
  })
  return stdout
}

async function isDedicated(adb: string, signal?: AbortSignal) {
  return (await command(adb, ['emu', 'avd', 'name'], signal, 3500)).split(/\s/)[0] === name
}

async function launch(sdk: string) {
  const home = dirname(sdk)
  const avd = join(home, 'avd')
  const emulatorHome = join(home, 'emulator-home')
  const config = await readFile(join(avd, name + '.ini'), 'utf8')
  if (!/^target=android-35\r?$/m.test(config)) throw accessRequired()
  const processHandle = spawn(join(sdk, 'emulator', 'emulator' + suffix), [
    '-avd', name, '-port', '5560', '-no-window', '-no-audio', '-no-boot-anim',
    '-snapshot', 'InkrailReady', '-no-metrics', '-accel', 'on', '-gpu', 'swiftshader',
    '-camera-front', 'none', '-camera-back', 'none'
  ], {
    cwd: home, stdio: 'ignore', windowsHide: true,
    env: { ...local(), ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk,
      ANDROID_AVD_HOME: avd, ANDROID_EMULATOR_HOME: emulatorHome, ANDROID_USER_HOME: emulatorHome }
  })
  await new Promise<void>((resolve, reject) => {
    processHandle.once('error', reject)
    processHandle.once('spawn', resolve)
  })
  owned = processHandle
  processHandle.once('exit', () => { if (owned === processHandle) owned = undefined })
  processHandle.unref()
}

function release(adb: string) {
  const child = owned
  if (!child) return
  clearTimeout(idle)
  const timer = setTimeout(async () => {
    try {
      if (child === owned && child.exitCode === null && await isDedicated(adb) && child === owned && idle === timer) {
        await command(adb, ['emu', 'kill'], undefined, 5_000)
      }
    } catch { /* a stopped emulator needs no cleanup */ }
  }, 120_000)
  idle = timer.unref()
}

// SDK location and cold-start consent are local files. No URL, repository
// entry or browser-facing preference can supply a path or device ID.
export async function device(dir: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const sdk = (await readFile(join(dir, 'android-sdk.txt'), 'utf8').catch(() => '')).trim()
  if (!isAbsolute(sdk) || /^[\\/]{2}/.test(sdk)) throw accessRequired()
  const adb = join(sdk, 'platform-tools', 'adb' + suffix)
  clearTimeout(idle)
  idle = undefined
  try {
    const state = await command(adb, ['get-state'], signal, 4500).catch(() => '')
    signal.throwIfAborted()
    if (state.trim() !== 'device') {
      if ((await readFile(join(dir, 'android-quickboot.txt'), 'utf8')).trim() !== name) throw accessRequired()
      signal.throwIfAborted()
      const { stdout } = await run(adb, ['devices'], { signal, timeout: 4000, env: local(), windowsHide: true, encoding: 'utf8' })
      signal.throwIfAborted()
      if (!owned && !stdout.split('\n').some(line => line.startsWith(serial + '\t'))) await launch(sdk)
      await command(adb, ['wait-for-device'], signal, 38_000)
    }
    if (!await isDedicated(adb, signal)) throw accessRequired()
    const invoke = (args: string[]) => command(adb, args, signal)
    while ((await invoke(['shell', 'getprop', 'sys.boot_completed'])).trim() !== '1') {
      await delay(600, undefined, { signal })
    }
    return {
      invoke,
      async cancel() {
        if (await isDedicated(adb)) await command(adb, ['shell', 'am', 'force-stop', 'org.inkrail.fanqie'], undefined, 3000)
      },
      close() { release(adb) }
    }
  } catch (error) {
    release(adb)
    throw error
  }
}
