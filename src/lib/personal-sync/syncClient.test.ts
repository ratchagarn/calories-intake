import { describe, expect, it, vi } from 'vitest'

import { createSyncClient } from './syncClient'
import type { FetchLike } from './types'

const createJsonResponse = (
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response =>
  new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  })

describe('createSyncClient', () => {
  describe('pull', () => {
    it('returns updated with data and exact quoted ETag on 200', async () => {
      const fetchFn = vi.fn<FetchLike>().mockResolvedValue(
        createJsonResponse(
          { schemaVersion: 1, items: [] },
          { status: 200, headers: { ETag: '"v1-abc"' } }
        )
      )

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com/',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.pull<{ schemaVersion: number; items: [] }>(
        'calories-intake',
        'foods',
        { etag: '"v0-prev"' }
      )

      expect(result).toEqual({
        status: 'updated',
        data: { schemaVersion: 1, items: [] },
        etag: '"v1-abc"',
      })
      expect(fetchFn).toHaveBeenCalledWith(
        'https://sync.example.com/sync/calories-intake/foods',
        expect.objectContaining({
          method: 'GET',
          cache: 'no-store',
          headers: {
            Authorization: 'Bearer jwt-token',
            'If-None-Match': '"v0-prev"',
          },
        })
      )
    })

    it('omits If-None-Match when etag is not provided', async () => {
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(
          createJsonResponse({ ok: true }, { headers: { ETag: '"e1"' } })
        )

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      await client.pull('my app', 'doc/key')

      expect(fetchFn).toHaveBeenCalledWith(
        'https://sync.example.com/sync/my%20app/doc%2Fkey',
        expect.objectContaining({
          headers: {
            Authorization: 'Bearer jwt-token',
          },
        })
      )
    })

    it('returns not-modified on 304', async () => {
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 304 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.pull('calories-intake', 'daily', {
        etag: '"v1"',
      })

      expect(result).toEqual({ status: 'not-modified' })
    })

    it('returns not-found on 404', async () => {
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 404 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.pull('calories-intake', 'daily')

      expect(result).toEqual({ status: 'not-found' })
    })

    it('calls onUnauthorized and returns unauthorized on 401', async () => {
      const onUnauthorized = vi.fn()
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 401 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'expired-token',
        onUnauthorized,
        fetchFn,
      })

      const result = await client.pull('calories-intake', 'daily')

      expect(result).toEqual({ status: 'unauthorized' })
      expect(onUnauthorized).toHaveBeenCalledTimes(1)
    })

    it('returns unauthorized without calling fetch when token is missing', async () => {
      const fetchFn = vi.fn<FetchLike>()

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => null,
        fetchFn,
      })

      const result = await client.pull('calories-intake', 'daily')

      expect(result).toEqual({ status: 'unauthorized' })
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('returns error when ETag header is missing on 200', async () => {
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(createJsonResponse({ items: [] }, { status: 200 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.pull('calories-intake', 'foods')

      expect(result).toEqual({
        status: 'error',
        message: 'Missing ETag header in pull response',
        httpStatus: 200,
      })
    })

    it('returns error on HTTP 500 or network failure', async () => {
      const fetch500 = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response('boom', { status: 500 }))

      const client500 = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn: fetch500,
      })

      expect(await client500.pull('calories-intake', 'daily')).toEqual({
        status: 'error',
        message: 'Pull failed with HTTP 500',
        httpStatus: 500,
      })

      const fetchNetwork = vi
        .fn<FetchLike>()
        .mockRejectedValue(new Error('offline'))

      const clientNetwork = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn: fetchNetwork,
      })

      expect(await clientNetwork.pull('calories-intake', 'daily')).toEqual({
        status: 'error',
        message: 'offline',
      })
    })
  })

  describe('push', () => {
    it('sends PUT with If-Match and returns ok with quoted ETag and numeric updatedAt', async () => {
      const updatedAt = 1766920000000
      const fetchFn = vi.fn<FetchLike>().mockResolvedValue(
        createJsonResponse(
          { etag: '"body-etag"', updatedAt },
          { status: 200, headers: { ETag: '"header-etag"' } }
        )
      )

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const payload = { value: 42 }
      const result = await client.push('calories-intake', 'daily', payload, {
        etag: '"prev-etag"',
      })

      expect(result).toEqual({
        status: 'ok',
        etag: '"header-etag"',
        updatedAt,
      })
      expect(fetchFn).toHaveBeenCalledWith(
        'https://sync.example.com/sync/calories-intake/daily',
        expect.objectContaining({
          method: 'PUT',
          headers: {
            Authorization: 'Bearer jwt-token',
            'Content-Type': 'application/json',
            'If-Match': '"prev-etag"',
          },
          body: JSON.stringify(payload),
        })
      )
    })

    it('returns conflict on 412', async () => {
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 412 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.push(
        'calories-intake',
        'daily',
        { value: 1 },
        { etag: '"stale"' }
      )

      expect(result).toEqual({ status: 'conflict' })
    })

    it('returns payload-too-large on 413', async () => {
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 413 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.push('calories-intake', 'daily', {
        value: 'huge',
      })

      expect(result).toEqual({ status: 'payload-too-large' })
    })

    it('calls onUnauthorized and returns unauthorized on 401', async () => {
      const onUnauthorized = vi.fn()
      const fetchFn = vi
        .fn<FetchLike>()
        .mockResolvedValue(new Response(null, { status: 401 }))

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'expired-token',
        onUnauthorized,
        fetchFn,
      })

      const result = await client.push('calories-intake', 'daily', { a: 1 })

      expect(result).toEqual({ status: 'unauthorized' })
      expect(onUnauthorized).toHaveBeenCalledTimes(1)
    })

    it('returns unauthorized without calling fetch when token is missing', async () => {
      const fetchFn = vi.fn<FetchLike>()

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => null,
        fetchFn,
      })

      const result = await client.push('calories-intake', 'daily', { a: 1 })

      expect(result).toEqual({ status: 'unauthorized' })
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('returns error when push response updatedAt is not a number', async () => {
      const fetchFn = vi.fn<FetchLike>().mockResolvedValue(
        createJsonResponse(
          { etag: '"e2"', updatedAt: '2026-12-28T00:00:00.000Z' },
          { status: 200, headers: { ETag: '"e2"' } }
        )
      )

      const client = createSyncClient({
        baseUrl: 'https://sync.example.com',
        getToken: () => 'jwt-token',
        fetchFn,
      })

      const result = await client.push('calories-intake', 'daily', { a: 1 })

      expect(result).toEqual({
        status: 'error',
        message: 'Malformed push response body',
        httpStatus: 200,
      })
    })
  })
})
