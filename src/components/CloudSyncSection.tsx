import { useEffect, useRef, useState } from 'react'
import { Button, List, Toast } from 'antd-mobile'
import styled from '@emotion/styled'

import { renderGoogleSignInButton } from '@/lib/personal-sync'
import type { AuthSession } from '@/lib/personal-sync'
import {
  authClient,
  SYNC_APP_ID,
  SYNC_DOC_KEYS,
  syncClient,
  syncConfig,
} from '@/services/personalSync'

interface CloudSyncSectionProps {
  visible: boolean
}

type ConnectionState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok'; message: string }
  | { kind: 'error'; message: string }

const CloudSyncSection = ({ visible }: CloudSyncSectionProps) => {
  const [session, setSession] = useState<AuthSession | null>(() =>
    authClient.getSession()
  )
  const [authBusy, setAuthBusy] = useState<boolean>(false)
  const [authError, setAuthError] = useState<string>('')
  const [connectionState, setConnectionState] = useState<ConnectionState>({
    kind: 'idle',
  })
  const buttonContainerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    return authClient.subscribe((nextSession) => {
      setSession(nextSession)
      if (!nextSession) {
        setConnectionState({ kind: 'idle' })
      }
    })
  }, [])

  useEffect(() => {
    if (!visible || session || !syncConfig.isConfigured) {
      return
    }

    const container = buttonContainerRef.current
    if (!container) {
      return
    }

    setAuthError('')

    let cancelled = false
    let rafId: number | null = null
    let cleanupButton: (() => void) | undefined
    let attempts = 0
    const maxAttempts = 10

    const mountButton = () => {
      if (cancelled) {
        return
      }

      const measuredWidth = Math.floor(container.clientWidth)
      if (measuredWidth <= 0 && attempts < maxAttempts) {
        attempts += 1
        rafId = window.requestAnimationFrame(mountButton)
        return
      }

      const buttonWidth =
        measuredWidth > 0 ? Math.min(Math.max(measuredWidth, 200), 320) : 260

      cleanupButton = renderGoogleSignInButton({
        container,
        clientId: syncConfig.googleClientId,
        buttonOptions: {
          width: buttonWidth,
        },
        onCredential: async (idToken) => {
          setAuthBusy(true)
          setAuthError('')

          const result = await authClient.exchangeGoogleIdToken(idToken)
          setAuthBusy(false)

          if (result.status === 'ok') {
            Toast.show({ content: 'Signed in', duration: 1000 })
            return
          }

          if (result.status === 'forbidden') {
            setAuthError('This Google account is not authorized for sync.')
            return
          }

          if (result.status === 'unauthorized') {
            setAuthError('Google authentication failed. Please try again.')
            return
          }

          setAuthError(result.message)
        },
        onError: (err) => {
          setAuthError(err.message)
        },
      })
    }

    rafId = window.requestAnimationFrame(mountButton)

    return () => {
      cancelled = true
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
      cleanupButton?.()
    }
  }, [visible, session])

  const handleCheckConnection = async () => {
    setConnectionState({ kind: 'checking' })

    const result = await syncClient.pull<unknown>(
      SYNC_APP_ID,
      SYNC_DOC_KEYS.daily
    )

    if (result.status === 'updated') {
      setConnectionState({
        kind: 'ok',
        message: `Connected (daily doc found, ETag: ${result.etag})`,
      })
      return
    }

    if (result.status === 'not-found') {
      setConnectionState({
        kind: 'ok',
        message: 'Connected (no cloud data yet)',
      })
      return
    }

    if (result.status === 'unauthorized') {
      setAuthError('Session expired. Please sign in again.')
      return
    }

    if (result.status === 'not-modified') {
      setConnectionState({
        kind: 'ok',
        message: 'Connected (up to date)',
      })
      return
    }

    setConnectionState({
      kind: 'error',
      message: `Connection failed: ${result.message}`,
    })
  }

  const handleSignOut = () => {
    authClient.clearSession()
    setAuthError('')
    setConnectionState({ kind: 'idle' })
    Toast.show({ content: 'Signed out', duration: 1000 })
  }

  return (
    <SectionWrapper>
      <SectionHeader>Cloud Sync</SectionHeader>
      <List>
        {!syncConfig.isConfigured ? (
          <List.Item>
            <MutedText>
              Cloud sync is not configured. Set VITE_SYNC_API_URL and
              VITE_GOOGLE_CLIENT_ID to enable sign-in.
            </MutedText>
          </List.Item>
        ) : session ? (
          <>
            <List.Item description={session.user.email}>Signed in as</List.Item>
            {connectionState.kind !== 'idle' &&
              connectionState.kind !== 'checking' && (
                <List.Item>
                  <StatusText isError={connectionState.kind === 'error'}>
                    {connectionState.message}
                  </StatusText>
                </List.Item>
              )}
            <List.Item>
              <ButtonRow>
                <Button
                  size="small"
                  color="primary"
                  fill="outline"
                  loading={connectionState.kind === 'checking'}
                  onClick={handleCheckConnection}
                >
                  Check Connection
                </Button>
                <Button
                  size="small"
                  color="danger"
                  fill="outline"
                  onClick={handleSignOut}
                >
                  Sign Out
                </Button>
              </ButtonRow>
            </List.Item>
          </>
        ) : (
          <SignInListItem>
            <SignInWrapper>
              <GoogleButtonContainer ref={buttonContainerRef} />
              {authBusy && <MutedText>Signing in...</MutedText>}
              {authError && <StatusText isError>{authError}</StatusText>}
            </SignInWrapper>
          </SignInListItem>
        )}
      </List>
    </SectionWrapper>
  )
}

export default CloudSyncSection

const SectionWrapper = styled.div`
  margin-top: 16px;
`

const SectionHeader = styled.div`
  padding: 8px 12px 6px;
  font-size: 13px;
  color: #666;
`

const SignInListItem = styled(List.Item)`
  .adm-list-item-content-main {
    min-height: 44px;
    overflow: visible;
  }
`

const SignInWrapper = styled.div`
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: 100%;
  padding: 4px 0;
  overflow: visible;
`

const GoogleButtonContainer = styled.div`
  width: 100%;
  min-height: 44px;
  overflow: visible;

  iframe {
    max-width: 100%;
    min-height: 40px;
  }
`

const ButtonRow = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`

const MutedText = styled.div`
  font-size: 13px;
  color: #666;
`

const StatusText = styled.div<{ isError?: boolean }>`
  font-size: 13px;
  color: ${(props) => (props.isError ? '#ff3141' : '#00b578')};
  word-break: break-word;
`
