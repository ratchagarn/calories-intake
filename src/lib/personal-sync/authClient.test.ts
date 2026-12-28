import { describe, expect, it, vi } from 'vitest'

import { createAuthClient } from './authClient'
import { createSyncClient } from './syncClient'
import type { AuthSession, FetchLike, StorageLike } from './types'

const createMemoryStorage = (): StorageLike => {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

const sampleSession: AuthSession = {
  token: 'signed-jwt-token',
  user: {
    id: 'user-123',
    email: 'me@example.com',
  },
}

describe('createAuthClient', () => {
  it('exchanges Google ID token, persists session, and notifies subscribers', async () => {
    const storage = createMemoryStorage()
    const fetchFn = vi.fn<FetchLike>().mockResolvedValue(
      new Response(JSON.stringify(sampleSession), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )
    const client = createAuthClient({
      baseUrl: 'https://sync.example.com/',
      storage,
      fetchFn,
    })

    const listener = vi.fn()
    const unsubscribe = client.subscribe(listener)

    const result = await client.exchangeGoogleIdToken('google-id-token')

    expect(result).toEqual({ status: 'ok', session: sampleSession })
    expect(client.getSession()).toEqual(sampleSession)
    expect(listener).toHaveBeenCalledWith(sampleSession)
    expect(fetchFn).toHaveBeenCalledWith(
      'https://sync.example.com/auth/google',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'google-id-token' }),
      })
    )

    unsubscribe()
    client.clearSession()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('returns unauthorized on 401 and forbidden on 403 without saving session', async () => {
    const storage = createMemoryStorage()
    const fetch401 = vi.fn<FetchLike>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Invalid ID token' }), {
        status: 401,
      })
    )
    const client401 = createAuthClient({
      baseUrl: 'https://sync.example.com',
      storage,
      fetchFn: fetch401,
    })

    expect(await client401.exchangeGoogleIdToken('bad-token')).toEqual({
      status: 'unauthorized',
      message: 'Invalid ID token',
    })
    expect(client401.getSession()).toBeNull()

    const fetch403 = vi.fn<FetchLike>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Email not allowed' }), {
        status: 403,
      })
    )
    const client403 = createAuthClient({
      baseUrl: 'https://sync.example.com',
      storage,
      fetchFn: fetch403,
    })

    expect(await client403.exchangeGoogleIdToken('other-user-token')).toEqual({
      status: 'forbidden',
      message: 'Email not allowed',
    })
    expect(client403.getSession()).toBeNull()
  })

  it('returns error on HTTP 500 or network error', async () => {
    const storage = createMemoryStorage()
    const client500 = createAuthClient({
      baseUrl: 'https://sync.example.com',
      storage,
      fetchFn: vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response('oops', { status: 500 })),
    })

    expect(await client500.exchangeGoogleIdToken('token')).toEqual({
      status: 'error',
      message: 'Authentication request failed (500)',
      httpStatus: 500,
    })

    const clientNetwork = createAuthClient({
      baseUrl: 'https://sync.example.com',
      storage,
      fetchFn: vi.fn<FetchLike>().mockRejectedValue(new Error('network down')),
    })

    expect(await clientNetwork.exchangeGoogleIdToken('token')).toEqual({
      status: 'error',
      message: 'network down',
    })
  })

  it('returns null when stored session JSON is missing or corrupted', () => {
    const storage = createMemoryStorage()
    storage.setItem('personal_sync_auth_session', '{not-valid-json')

    const client = createAuthClient({
      baseUrl: 'https://sync.example.com',
      storage,
      fetchFn: vi.fn<FetchLike>(),
    })

    expect(client.getSession()).toBeNull()

    storage.setItem(
      'personal_sync_auth_session',
      JSON.stringify({ token: '', user: { id: 'u', email: 'e' } })
    )
    expect(client.getSession()).toBeNull()
  })

  it('clears persisted session when syncClient receives 401', async () => {
    const storage = createMemoryStorage()
    const authClient = createAuthClient({
      baseUrl: 'https://sync.example.com',
      storage,
      fetchFn: vi.fn<FetchLike>(),
    })
    authClient.saveSession(sampleSession)

    const listener = vi.fn()
    authClient.subscribe(listener)

    const syncClient = createSyncClient({
      baseUrl: 'https://sync.example.com',
      getToken: () => authClient.getSession()?.token ?? null,
      onUnauthorized: () => authClient.handleUnauthorized(),
      fetchFn: vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 401 })),
    })

    const result = await syncClient.pull('calories-intake', 'daily')

    expect(result).toEqual({ status: 'unauthorized' })
    expect(authClient.getSession()).toBeNull()
    expect(listener).toHaveBeenCalledWith(null)
  })
})
