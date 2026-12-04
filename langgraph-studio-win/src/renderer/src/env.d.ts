import type { StudioApi } from '../../shared/types'

declare global {
  interface Window {
    studioApi: StudioApi
  }
}

export {}
