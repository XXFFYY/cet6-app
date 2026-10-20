import { defineComponent, type PropType } from 'vue'
import type { CapabilityId } from '../ai-contract'
import { canUseCapability } from '../services/aiRuntime'

export const CapabilityGate = defineComponent({
  name: 'CapabilityGate',
  props: {
    cap: {
      type: String as PropType<CapabilityId>,
      required: true
    }
  },
  setup(props, { slots }) {
    return () => {
      if (canUseCapability(props.cap)) {
        return slots.default ? slots.default() : null
      }
      return null
    }
  }
})
