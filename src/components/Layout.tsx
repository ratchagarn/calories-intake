import type { FC, ReactNode } from 'react'

import { useState } from 'react'
import { NavBar } from 'antd-mobile'
import { MoreOutline } from 'antd-mobile-icons'
import styled from '@emotion/styled'

import PwaUpdateBanner from '@/components/PwaUpdateBanner'
import SettingsPopup from '@/components/SettingsPopup'
import useDB from '@/hooks/useDB'
import type { AggregateSyncStatus } from '@/hooks/useDB'

interface LayoutProps {
  title: ReactNode
  backArrow?: boolean
}

const getSyncDotConfig = (
  status: AggregateSyncStatus
): { color: string; label: string } | null => {
  switch (status) {
    case 'syncing':
      return { color: '#1677ff', label: 'Syncing' }
    case 'pending':
    case 'offline-pending':
      return { color: '#ff8f1f', label: 'Offline / Pending' }
    case 'error':
      return { color: '#ff3141', label: 'Sync error' }
    default:
      return null
  }
}

const Layout: FC<LayoutProps> = ({ title, children }) => {
  const { sync } = useDB()
  const [settingsVisible, setSettingsPopupVisible] = useState<boolean>(false)
  const syncDot = getSyncDotConfig(sync.status)

  const right = (
    <RightActions onClick={() => setSettingsPopupVisible(true)}>
      {syncDot && (
        <SyncDot
          color={syncDot.color}
          title={syncDot.label}
          aria-label={syncDot.label}
        />
      )}
      <MoreOutline />
    </RightActions>
  )

  return (
    <>
      <LayoutContainer>
        <HeaderSafeArea>
          <StyledNavbar backArrow={false} right={right}>
            {title}
          </StyledNavbar>
        </HeaderSafeArea>
        <PwaUpdateBanner />
        <Content>{children}</Content>
      </LayoutContainer>
      <SettingsPopup
        visible={settingsVisible}
        onClose={() => setSettingsPopupVisible(false)}
      />
    </>
  )
}

export default Layout

const RightActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 24px;
  cursor: pointer;
`

const SyncDot = styled.span<{ color: string }>`
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: ${(props) => props.color};
`

const LayoutContainer = styled.div`
  display: flex;
  flex-direction: column;
`

const HeaderSafeArea = styled.header`
  position: sticky;
  top: 0;
  z-index: 10;
  background-color: #ffffff;
  padding-top: calc(env(safe-area-inset-top, 0px) + 28px);
  box-shadow: 0 0 4px rgb(0 0 0 / 20%);
`

const StyledNavbar = styled(NavBar)`
  background-color: #ffffff;
`

const Content = styled.div`
  padding: 12px;
  background-color: #efefef;
  overflow: auto;
`
