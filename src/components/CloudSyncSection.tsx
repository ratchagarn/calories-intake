import { useEffect, useRef, useState } from 'react'
import { Button, List, Toast } from 'antd-mobile'
import dayjs from 'dayjs'
import styled from '@emotion/styled'

import useDB from '@/hooks/useDB'
import type { AggregateSyncStatus } from '@/hooks/useDB'
import { renderGoogleSignInButton } from '@/lib/personal-sync'
import type { AuthSession } from '@/lib/personal-sync'
import { authClient, syncConfig } from '@/services/personalSync'

interface CloudSyncSectionProps {
  visible: boolean
}

const getStatusLabel = (status: AggregateSyncStatus): string => {
  switch (status) {
    case 'synced':
      return 'Synced'
    case 'syncing':
      return 'Syncing...'
    case 'pending':
    case 'offline-pending':
      return 'Offline / Pending'
    case 'error':
      return 'Error'
    default:
      return 'Ready'
  }
}

const getStatusColor = (status: AggregateSyncStatus): string => {
  switch (status) {
    case 'synced':
      return '#00b578'
    case 'syncing':
      return '#1677ff'
    case 'pending':
    case 'offline-pending':
      return '#ff8f1f'
    case 'error':
      return '#ff3141'
    default:
      return '#666'
  }
}

const CloudSyncSection = ({ visible }: CloudSyncSectionProps) => {
  const { sync } = useDB()
  const [session, setSession] = useState<AuthSession | null>(() =>
    authClient.getSession()
  )
  const [authBusy, setAuthBusy] = useState<boolean>(false)
  const [authError, setAuthError] = useState<string>('')
  const buttonContainerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    return authClient.subscribe((nextSession) => {
      setSession(nextSession)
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

  const handleSyncNow = async () => {
    await sync.syncNow()
  }

  const handleSignOut = () => {
    authClient.clearSession()
    setAuthError('')
    Toast.show({ content: 'Signed out', duration: 1000 })
  }

  const formattedLastSynced = sync.lastSyncedAt
    ? dayjs(sync.lastSyncedAt).format('YYYY-MM-DD HH:mm:ss')
    : 'Never'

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
            <List.Item
              extra={
                <StatusBadge color={getStatusColor(sync.status)}>
                  {getStatusLabel(sync.status)}
                </StatusBadge>
              }
              description={
                sync.error ? (
                  <ErrorText>{sync.error}</ErrorText>
                ) : (
                  `Last synced: ${formattedLastSynced}`
                )
              }
            >
              Sync Status
            </List.Item>
            <List.Item>
              <ButtonRow>
                <Button
                  size="small"
                  color="primary"
                  fill="outline"
                  loading={sync.isSyncing}
                  onClick={handleSyncNow}
                >
                  Sync Now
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
              {authError && <ErrorText>{authError}</ErrorText>}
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

const StatusBadge = styled.span<{ color: string }>`
  font-size: 13px;
  font-weight: 500;
  color: ${(props) => props.color};
`

const ErrorText = styled.div`
  font-size: 13px;
  color: #ff3141;
  word-break: break-word;
`
