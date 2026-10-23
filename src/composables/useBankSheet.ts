import { computed, ref } from 'vue'

export type BankSheetMode = 'peek' | 'half' | 'full'

// 备选词池抽屉折叠与拖拽状态
export function useBankSheet(initialMode: BankSheetMode) {
  const bankSheetMode = ref<BankSheetMode>(initialMode)
  const customBankHeightVh = ref<number | null>(null)
  const isBankDragging = ref(false)
  let bankDragCleanup: () => void = () => {}
  let bankDidDrag = false
  let bankDragStartY = 0
  let bankDragStartHeightVh = 38

  function setBankSheetMode(mode: BankSheetMode) {
    bankSheetMode.value = mode
    customBankHeightVh.value = null
  }

  function toggleBankSheet() {
    if (bankDidDrag) { bankDidDrag = false; return }
    if (bankSheetMode.value === 'peek') {
      setBankSheetMode('half')
    } else if (bankSheetMode.value === 'half') {
      setBankSheetMode('peek')
    } else {
      setBankSheetMode('half')
    }
  }

  function onBankDragStart(e: MouseEvent | TouchEvent) {
    bankDragCleanup(); bankDidDrag = false
    isBankDragging.value = true
    bankDragStartY = 'touches' in e ? e.touches[0].clientY : e.clientY
    const curHeightPx = document.querySelector('.word-bank-card')?.clientHeight || (window.innerHeight * 0.38)
    bankDragStartHeightVh = (curHeightPx / window.innerHeight) * 100

    const onDragMove = (moveEvt: MouseEvent | TouchEvent) => {
      if (!isBankDragging.value) return
      const currentY = 'touches' in moveEvt ? moveEvt.touches[0].clientY : moveEvt.clientY
      if (Math.abs(bankDragStartY - currentY) > 8) bankDidDrag = true
      if (moveEvt.cancelable) moveEvt.preventDefault()
      const deltaY = bankDragStartY - currentY // 向上拖为正，向下拖为负
      const deltaVh = (deltaY / window.innerHeight) * 100
      const nextVh = Math.min(Math.max(bankDragStartHeightVh + deltaVh, 8), 75)
      customBankHeightVh.value = Math.round(nextVh)
    }

    const onDragEnd = () => {
      isBankDragging.value = false
      window.removeEventListener('mousemove', onDragMove)
      window.removeEventListener('mouseup', onDragEnd)
      window.removeEventListener('touchmove', onDragMove)
      window.removeEventListener('touchend', onDragEnd)
      window.removeEventListener('touchcancel', onDragEnd)

      if (customBankHeightVh.value !== null) {
        if (customBankHeightVh.value < 16) {
          setBankSheetMode('peek')
        } else if (customBankHeightVh.value > 52) {
          setBankSheetMode('full')
        } else {
          setBankSheetMode('half')
        }
      }
    }

    bankDragCleanup = onDragEnd
    window.addEventListener('touchcancel', onDragEnd)
    window.addEventListener('mousemove', onDragMove)
    window.addEventListener('mouseup', onDragEnd)
    window.addEventListener('touchmove', onDragMove, { passive: false })
    window.addEventListener('touchend', onDragEnd)
  }

  const bankSheetStyle = computed(() => {
    if (customBankHeightVh.value !== null) {
      return { height: `${customBankHeightVh.value}vh` }
    }
    if (bankSheetMode.value === 'peek') {
      return { height: '54px' }
    }
    if (bankSheetMode.value === 'full') {
      return { height: '65vh' }
    }
    return { height: '36vh' }
  })

  return {
    bankSheetMode, isBankDragging, bankSheetStyle,
    setBankSheetMode, toggleBankSheet, onBankDragStart,
    cancelBankDrag: () => bankDragCleanup()
  }
}
