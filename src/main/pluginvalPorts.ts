import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileKind, LocatorPorts } from '../core/pluginvalLocator'
import { nodeFs } from './nodeFs'

/** Real-filesystem ports for the pluginval locator. `appDir` is the folder that holds plugins.yaml and `.env`. */
export function nodeLocatorPorts(appDir: string, env: NodeJS.ProcessEnv): LocatorPorts {
  return {
    env,
    platform: process.platform === 'win32' ? 'win32' : 'posix',
    fileKind: async (path): Promise<FileKind> => {
      try {
        const st = await lstat(path)
        return st.isSymbolicLink() ? 'symlink' : st.isFile() ? 'file' : 'other'
      } catch {
        return 'missing'
      }
    },
    // nodeFs.readFile refuses links, non-regular files and files over 1 MiB; any failure means "no .env".
    readEnvFile: () => nodeFs.readFile(join(appDir, '.env')).catch(() => null)
  }
}
