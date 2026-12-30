import type { FC } from 'react'
import { Button } from 'antd-mobile'
import { CloseOutline } from 'antd-mobile-icons'
import styled from '@emotion/styled'

import { usePwaUpdate } from '@/hooks/usePwaUpdate'

const PwaUpdateBanner: FC = () => {
  const { updateAvailable, isUpdating, applyUpdate, dismissUpdate } =
    usePwaUpdate()

  if (!updateAvailable) {
    return null
  }

  return (
    <Banner role="status" aria-live="polite">
      <Message>New version available</Message>
      <Actions>
        <Button
          size="mini"
          color="primary"
          loading={isUpdating}
          onClick={() => void applyUpdate()}
        >
          Reload
        </Button>
        <DismissButton
          type="button"
          aria-label="Dismiss update"
          disabled={isUpdating}
          onClick={dismissUpdate}
        >
          <CloseOutline />
        </DismissButton>
      </Actions>
    </Banner>
  )
}

export default PwaUpdateBanner

const Banner = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background-color: #e6f4ff;
  border-bottom: 1px solid #bae0ff;
  font-size: 13px;
  color: #0958d9;
`

const Message = styled.span`
  font-weight: 500;
`

const Actions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
`

const DismissButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  background: transparent;
  color: #0958d9;
  font-size: 14px;
  cursor: pointer;

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
`
