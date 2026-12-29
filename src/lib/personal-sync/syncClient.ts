import type { FetchLike, PullResult, PushResult } from './types'

export interface SyncClientConfig {
  baseUrl: string
  getToken: () => string | null
  onUnauthorized?: () => void
  fetchFn?: FetchLike
}

export interface PullOptions {
  etag?: string | null
  signal?: AbortSignal
}

export interface PushOptions {
  etag?: string | null
  signal?: AbortSignal
}

export interface SyncClient {
  pull<T>(
    appId: string,
    docKey: string,
    options?: PullOptions
  ): Promise<PullResult<T>>
  push<T>(
    appId: string,
    docKey: string,
    data: T,
    options?: PushOptions
  ): Promise<PushResult>
}

const normalizeBaseUrl = (baseUrl: string): string =>
  baseUrl.trim().replace(/\/+$/, '')

const buildDocUrl = (baseUrl: string, appId: string, docKey: string): string =>
  `${baseUrl}/sync/${encodeURIComponent(appId)}/${encodeURIComponent(docKey)}`

const parsePushBody = (
  value: unknown
): { etag?: string; updatedAt: number } | null => {
  if (!value || typeof value !== 'object') {
    return null
  }
  const record = value as Record<string, unknown>
  if (typeof record.updatedAt !== 'number' || !Number.isFinite(record.updatedAt)) {
    return null
  }
  if (record.etag !== undefined && typeof record.etag !== 'string') {
    return null
  }
  return {
    etag: record.etag,
    updatedAt: record.updatedAt,
  }
}

export const createSyncClient = (config: SyncClientConfig): SyncClient => {
  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const fetchFn: FetchLike = config.fetchFn ?? globalThis.fetch

  const pull = async <T>(
    appId: string,
    docKey: string,
    options?: PullOptions
  ): Promise<PullResult<T>> => {
    const token = config.getToken()
    if (!token) {
      return { status: 'unauthorized' }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    }

    if (options?.etag) {
      headers['If-None-Match'] = options.etag
    }

    let response: Response
    try {
      response = await fetchFn(buildDocUrl(baseUrl, appId, docKey), {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: options?.signal,
      })
    } catch (err: unknown) {
      return {
        status: 'error',
        message:
          err instanceof Error ? err.message : 'Network error during pull',
      }
    }

    if (response.status === 304) {
      return { status: 'not-modified' }
    }

    if (response.status === 404) {
      return { status: 'not-found' }
    }

    if (response.status === 401) {
      config.onUnauthorized?.()
      return { status: 'unauthorized' }
    }

    if (!response.ok) {
      return {
        status: 'error',
        message: `Pull failed with HTTP ${response.status}`,
        httpStatus: response.status,
      }
    }

    const etag = response.headers.get('ETag')
    if (!etag) {
      return {
        status: 'error',
        message: 'Missing ETag header in pull response',
        httpStatus: response.status,
      }
    }

    try {
      const data = (await response.json()) as T
      return { status: 'updated', data, etag }
    } catch {
      return {
        status: 'error',
        message: 'Invalid JSON in pull response',
        httpStatus: response.status,
      }
    }
  }

  const push = async <T>(
    appId: string,
    docKey: string,
    data: T,
    options?: PushOptions
  ): Promise<PushResult> => {
    const token = config.getToken()
    if (!token) {
      return { status: 'unauthorized' }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }

    if (options?.etag) {
      headers['If-Match'] = options.etag
    }

    let response: Response
    try {
      response = await fetchFn(buildDocUrl(baseUrl, appId, docKey), {
        method: 'PUT',
        headers,
        body: JSON.stringify(data),
        signal: options?.signal,
      })
    } catch (err: unknown) {
      return {
        status: 'error',
        message:
          err instanceof Error ? err.message : 'Network error during push',
      }
    }

    if (response.status === 412) {
      return { status: 'conflict' }
    }

    if (response.status === 413) {
      return { status: 'payload-too-large' }
    }

    if (response.status === 401) {
      config.onUnauthorized?.()
      return { status: 'unauthorized' }
    }

    if (!response.ok) {
      return {
        status: 'error',
        message: `Push failed with HTTP ${response.status}`,
        httpStatus: response.status,
      }
    }

    let rawBody: unknown
    try {
      rawBody = await response.json()
    } catch {
      return {
        status: 'error',
        message: 'Invalid JSON in push response',
        httpStatus: response.status,
      }
    }

    const parsed = parsePushBody(rawBody)
    if (!parsed) {
      return {
        status: 'error',
        message: 'Malformed push response body',
        httpStatus: response.status,
      }
    }

    const etag = response.headers.get('ETag') ?? parsed.etag
    if (!etag) {
      return {
        status: 'error',
        message: 'Missing ETag in push response',
        httpStatus: response.status,
      }
    }

    return {
      status: 'ok',
      etag,
      updatedAt: parsed.updatedAt,
    }
  }

  return { pull, push }
}
