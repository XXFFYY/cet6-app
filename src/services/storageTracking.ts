import { isStudySetting } from './studyMerge'
/** Keep timestamps in the same IndexedDB transaction as the actual mutation. */
export function trackStudyDatabase<T extends object>(db: T): T {
  function transaction(names: any, mode?: IDBTransactionMode, options?: any) {
    const tx = (db as any).transaction(names, mode, options)
    if (mode !== 'readwrite') return tx
    let changed = false, themeChanged = false
    const stores = new Map<string, any>()
    const wrapStore = (store: any) => {
      if (stores.has(store.name)) return stores.get(store.name)
      const wrapped = new Proxy(store, {get(target, property) {
        if (property === 'put') return async (value: any, key?: any) => {
          if (target.name === 'settings' && key === 'app:theme-preference') themeChanged = true
          const tracked = target.name === 'settings' && typeof key === 'string' && isStudySetting(key)
          if (tracked && JSON.stringify(await target.get(key)) !== JSON.stringify(value)) {
            await target.put(Date.now(), `_sync:timestamp:${key}`)
            changed = true
          }
          if (target.name === 'vocabulary' || target.name === 'attempts') value = {...value, updated_at: Date.now()}
          return key === undefined ? target.put(value) : target.put(value, key)
        }
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      }})
      stores.set(store.name, wrapped)
      return wrapped
    }
    void tx.done.then(() => {
      if (typeof window === 'undefined') return
      if (changed) window.dispatchEvent(new Event('cet6:study-activity-changed'))
      if (themeChanged) window.dispatchEvent(new Event('cet6:theme-setting-changed'))
    }).catch(() => {})
    return new Proxy(tx, {get(target, property) {
      if (property === 'store') { const value = target.store; return value ? wrapStore(value) : value }
      if (property === 'objectStore') return (name: string) => wrapStore(target.objectStore(name))
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }})
  }
  return new Proxy(db, {get(target, property) {
    if (property === 'transaction') return transaction
    if (property === 'put') return async (name: string, value: any, key?: any) => {
      const tx = transaction(name, 'readwrite')
      const result = await tx.store.put(value, key)
      await tx.done
      return result
    }
    const value = Reflect.get(target, property, target)
    return typeof value === 'function' ? value.bind(target) : value
  }})
}
