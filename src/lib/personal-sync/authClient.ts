import type {
  AuthExchangeResult,
  AuthSession,
  FetchLike,
  StorageLike,
} from './types'

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client'
const DEFAULT_STORAGE_KEY = 'personal_sync_auth_session'

interface GoogleCredentialResponse {
  credential?: string
}

interface GoogleButtonConfiguration {
  type?: 'standard' | 'icon'
  theme?: 'outline' | 'filled_blue' | 'filled_black'
  size?: 'large' | 'medium' | 'small'
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
  shape?: 'rectangular' | 'pill' | 'circle' | 'square'
  width?: number | string
}

interface GoogleAccountsId {
  initialize(config: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
  }): void
  renderButton(parent: HTMLElement, options: GoogleButtonConfiguration): void
  disableAutoSelect?: () => void
}

interface WindowWithGoogle extends Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsId
    }
  }
}

let gisScriptPromise: Promise<void> | null = null
let initializedClientId: string | null = null
let activeCredentialHandler:
  | ((response: GoogleCredentialResponse) => void)
  | null = null

const getGoogleAccountsId = (): GoogleAccountsId | undefined => {
  if (typeof window === 'undefined') {
    return undefined
  }
  return (window as WindowWithGoogle).google?.accounts?.id
}

export const loadGoogleIdentityScript = (): Promise<void> => {
  if (getGoogleAccountsId()) {
    return Promise.resolve()
  }

  if (typeof document === 'undefined') {
    return Promise.reject(
      new Error('Google Identity Services requires a browser environment')
    )
  }

  if (gisScriptPromise) {
    return gisScriptPromise
  }

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    )

    if (existing) {
      if (getGoogleAccountsId()) {
        resolve()
        return
      }
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener(
        'error',
        () => {
          gisScriptPromise = null
          reject(new Error('Failed to load Google Identity Services script'))
        },
        { once: true }
      )
      return
    }

    const script = document.createElement('script')
    script.src = GIS_SCRIPT_SRC
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => {
      gisScriptPromise = null
      script.remove()
      reject(new Error('Failed to load Google Identity Services script'))
    }
    document.head.appendChild(script)
  })

  return gisScriptPromise
}

export interface RenderGoogleSignInButtonOptions {
  container: HTMLElement
  clientId: string
  onCredential: (idToken: string) => void
  onError?: (error: Error) => void
  buttonOptions?: GoogleButtonConfiguration
}

export const renderGoogleSignInButton = (
  options: RenderGoogleSignInButtonOptions
): (() => void) => {
  let cancelled = false
  const credentialHandler = (response: GoogleCredentialResponse) => {
    if (cancelled) {
      return
    }
    if (!response.credential) {
      options.onError?.(new Error('Google Sign-In did not return an ID token'))
      return
    }
    options.onCredential(response.credential)
  }

  activeCredentialHandler = credentialHandler

  loadGoogleIdentityScript()
    .then(() => {
      if (cancelled) {
        return
      }

      const googleId = getGoogleAccountsId()
      if (!googleId) {
        options.onError?.(
          new Error('Google Identity Services failed to initialize')
        )
        return
      }

      if (initializedClientId !== options.clientId) {
        googleId.initialize({
          client_id: options.clientId,
          callback: (response) => {
            activeCredentialHandler?.(response)
          },
        })
        initializedClientId = options.clientId
      }

      options.container.innerHTML = ''
      googleId.renderButton(options.container, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        ...options.buttonOptions,
      })
    })
    .catch((err: unknown) => {
      if (cancelled) {
        return
      }
      options.onError?.(
        err instanceof Error
          ? err
          : new Error('Unable to load Google Sign-In button')
      )
    })

  return () => {
    cancelled = true
    if (activeCredentialHandler === credentialHandler) {
      activeCredentialHandler = null
    }
  }
}

export interface AuthClientConfig {
  baseUrl: string
  storageKey?: string
  storage?: StorageLike
  fetchFn?: FetchLike
}

export interface AuthClient {
  getSession(): AuthSession | null
  saveSession(session: AuthSession): void
  clearSession(): void
  handleUnauthorized(): void
  exchangeGoogleIdToken(idToken: string): Promise<AuthExchangeResult>
  subscribe(listener: (session: AuthSession | null) => void): () => void
}

const getDefaultStorage = (): StorageLike | null => {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    return null
  }
  return null
}

const normalizeBaseUrl = (baseUrl: string): string =>
  baseUrl.trim().replace(/\/+$/, '')

const isValidSession = (value: unknown): value is AuthSession => {
  if (!value || typeof value !== 'object') {
    return false
  }
  const candidate = value as Record<string, unknown>
  if (typeof candidate.token !== 'string' || !candidate.token) {
    return false
  }
  if (!candidate.user || typeof candidate.user !== 'object') {
    return false
  }
  const user = candidate.user as Record<string, unknown>
  return (
    typeof user.id === 'string' &&
    user.id.length > 0 &&
    typeof user.email === 'string' &&
    user.email.length > 0
  )
}

const extractErrorMessage = async (
  response: Response,
  fallback: string
): Promise<string> => {
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>
      if (typeof record.error === 'string' && record.error) {
        return record.error
      }
      if (typeof record.message === 'string' && record.message) {
        return record.message
      }
    }
  } catch {
    // Ignore non-JSON error body and use fallback.
  }
  return fallback
}

export const createAuthClient = (config: AuthClientConfig): AuthClient => {
  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const storageKey = config.storageKey ?? DEFAULT_STORAGE_KEY
  const storage = config.storage ?? getDefaultStorage()
  const fetchFn: FetchLike = config.fetchFn ?? globalThis.fetch
  const listeners = new Set<(session: AuthSession | null) => void>()

  const notify = (session: AuthSession | null) => {
    listeners.forEach((listener) => {
      listener(session)
    })
  }

  const getSession = (): AuthSession | null => {
    if (!storage) {
      return null
    }
    try {
      const raw = storage.getItem(storageKey)
      if (!raw) {
        return null
      }
      const parsed: unknown = JSON.parse(raw)
      return isValidSession(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  const saveSession = (session: AuthSession): void => {
    if (storage) {
      try {
        storage.setItem(storageKey, JSON.stringify(session))
      } catch {
        // Ignore storage quota/access errors.
      }
    }
    notify(session)
  }

  const clearSession = (): void => {
    if (storage) {
      try {
        storage.removeItem(storageKey)
      } catch {
        // Ignore storage access errors.
      }
    }
    getGoogleAccountsId()?.disableAutoSelect?.()
    notify(null)
  }

  const handleUnauthorized = (): void => {
    clearSession()
  }

  const exchangeGoogleIdToken = async (
    idToken: string
  ): Promise<AuthExchangeResult> => {
    if (!idToken) {
      return {
        status: 'unauthorized',
        message: 'Missing Google ID token',
      }
    }

    let response: Response
    try {
      response = await fetchFn(`${baseUrl}/auth/google`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ idToken }),
      })
    } catch (err: unknown) {
      return {
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Network error during authentication',
      }
    }

    if (response.status === 401) {
      const message = await extractErrorMessage(
        response,
        'Google authentication failed'
      )
      return { status: 'unauthorized', message }
    }

    if (response.status === 403) {
      const message = await extractErrorMessage(
        response,
        'Account is not authorized for sync'
      )
      return { status: 'forbidden', message }
    }

    if (!response.ok) {
      const message = await extractErrorMessage(
        response,
        `Authentication request failed (${response.status})`
      )
      return {
        status: 'error',
        message,
        httpStatus: response.status,
      }
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return {
        status: 'error',
        message: 'Invalid JSON response from auth endpoint',
        httpStatus: response.status,
      }
    }

    if (!isValidSession(payload)) {
      return {
        status: 'error',
        message: 'Malformed auth session response',
        httpStatus: response.status,
      }
    }

    saveSession(payload)
    return { status: 'ok', session: payload }
  }

  const subscribe = (
    listener: (session: AuthSession | null) => void
  ): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    getSession,
    saveSession,
    clearSession,
    handleUnauthorized,
    exchangeGoogleIdToken,
    subscribe,
  }
}
