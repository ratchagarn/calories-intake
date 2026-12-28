import { createAuthClient, createSyncClient } from '@/lib/personal-sync'

export const SYNC_APP_ID = 'calories-intake'

export const SYNC_DOC_KEYS = {
  foods: 'foods',
  daily: 'daily',
} as const

const apiUrl = (import.meta.env.VITE_SYNC_API_URL ?? '').trim()
const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim()

export const syncConfig = {
  apiUrl,
  googleClientId,
  isConfigured: Boolean(apiUrl && googleClientId),
}

export const authClient = createAuthClient({
  baseUrl: apiUrl,
})

export const syncClient = createSyncClient({
  baseUrl: apiUrl,
  getToken: () => authClient.getSession()?.token ?? null,
  onUnauthorized: () => authClient.handleUnauthorized(),
})
