import { useState, useCallback } from 'react'
import { Input, Popup, Button, FloatingBubble, Toast } from 'antd-mobile'
import { CheckOutline, CloseOutline, ShrinkOutline } from 'antd-mobile-icons'
import { v4 as uuidv4 } from 'uuid'

import type { FoodDB } from '@/hooks/useDB'

interface MergeFoodsProps {
  mode: MergeFoodBubbleProps['mode']
  onStartMergeClick?: VoidFunction
  onStopMergeClick?: VoidFunction
  onMerged: (name: string) => void
}

export const MergeFoods = ({
  mode,
  onStartMergeClick,
  onStopMergeClick,
  onMerged,
}: MergeFoodsProps) => {
  const [popupVisible, setPopupVisible] = useState(false)
  const [mergeName, setMergeName] = useState('')

  const handleOpenPopup = useCallback(() => {
    setMergeName('')
    setPopupVisible(true)
  }, [])

  return (
    <>
      <Popup visible={popupVisible} bodyStyle={{ height: '90vh' }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: 16,
          }}
        >
          <label>Merge Food Name</label>
          <Input
            value={mergeName}
            onChange={setMergeName}
            placeholder="Please fill merge food name..."
          />
          <Button
            style={{ marginTop: 16 }}
            color="primary"
            onClick={() => {
              const trimmedName = mergeName.trim()

              if (trimmedName) {
                onMerged(trimmedName)
                setMergeName('')
                setPopupVisible(false)
                Toast.show({
                  content: 'Merge successed!',
                  duration: 500,
                })
              }
            }}
          >
            Merge
          </Button>
          <Button
            onClick={() => {
              setMergeName('')
              setPopupVisible(false)
            }}
          >
            Cancel
          </Button>
        </div>
      </Popup>
      {mode === 'normal' ? (
        <FloatingBubble style={getBubbleStyles()} onClick={onStartMergeClick}>
          <ShrinkOutline fontSize={24} />
        </FloatingBubble>
      ) : null}
      {mode === 'select' ? (
        <>
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: 180,
              opacity: 0.6,
              // backgroundColor: 'red',
            }}
          />
          <FloatingBubble style={getBubbleStyles()} onClick={handleOpenPopup}>
            <CheckOutline fontSize={24} />
          </FloatingBubble>
          <FloatingBubble
            style={getBubbleStyles(72, true)}
            onClick={onStopMergeClick}
          >
            <CloseOutline fontSize={24} />
          </FloatingBubble>
        </>
      ) : null}
    </>
  )
}

MergeFoods.useMergeFoods = useMergeFoods

function getBubbleStyles(right = 16, invert = false) {
  const baseStyles = {
    '--initial-position-bottom': '32px',
    '--initial-position-right': `${right}px`,
    '--edge-distance': '16px',
  }

  return invert
    ? {
        ...baseStyles,
        '--adm-color-primary': 'white',
        '--adm-color-white': '#333',
      }
    : baseStyles
}

export function useMergeFoods() {
  const [mode, setMode] = useState<MergeFoodBubbleProps['mode']>('normal')
  const [selectedFoods, setSelectedFoods] = useState<FoodDB[]>([])

  const reset = useCallback(() => {
    setMode('normal')
    setSelectedFoods([])
  }, [])

  const switchMode = useCallback((nextMode: MergeFoodBubbleProps['mode']) => {
    setMode(nextMode)
  }, [])

  const toggleSelectedFoods = useCallback(
    (nextFood: FoodDB) => {
      const dupFood = selectedFoods.find((f) => f.id === nextFood.id)

      if (dupFood) {
        setSelectedFoods((state) => state.filter((s) => s.id !== nextFood.id))
      } else {
        setSelectedFoods((state) => state.concat(nextFood))
      }
    },
    [selectedFoods]
  )

  const createMergeFoods = (name: string): FoodDB => {
    const rawTotals = selectedFoods.reduce(
      (acc, current) => {
        const m = current.multiplier ?? 1

        return {
          carb: acc.carb + current.carb * m,
          pro: acc.pro + current.pro * m,
          fat: acc.fat + current.fat * m,
          kcal: acc.kcal + current.kcal * m,
        }
      },
      { carb: 0, pro: 0, fat: 0, kcal: 0 }
    )

    const totalNutrients = {
      carb: Math.round(rawTotals.carb),
      pro: Math.round(rawTotals.pro),
      fat: Math.round(rawTotals.fat),
      kcal: Math.round(rawTotals.kcal),
    }

    return {
      id: uuidv4(),
      name,
      unit: 'srv',
      qty: 1,
      multiplier: 1,
      state: 'COOKED',
      ...totalNutrients,
    }
  }

  return {
    mode,
    switchMode,
    selectedFoods,
    toggleSelectedFoods,
    createMergeFoods,
    reset,
  }
}

interface MergeFoodBubbleProps {
  mode: 'normal' | 'select'
  onClick: VoidFunction
}
