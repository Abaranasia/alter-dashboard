/// <reference types="vite/client" />
import type { AlterApi } from '../../shared/ipc'

declare global {
  interface Window {
    alter: AlterApi
  }
}
export {}
