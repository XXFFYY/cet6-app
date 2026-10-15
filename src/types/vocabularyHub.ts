export type VocabularyTrack = 'notebook' | 'core'
export interface VocabularyEntryIntent { track: VocabularyTrack; action?: 'browse' | 'start-review' | 'resume-study' | 'start-study'; count?: number; wordIds?: string[]; focusWordId?: string }
export interface ListAnchor { id?: string; offset: number; scrollTop: number }
export interface VocabularyHubState {
  version: 1; activeTrack: VocabularyTrack
  notebook: { query: string; filter: 'all' | 'due' | 'learning' | 'mastered'; stage: number | null; batchSize: number; anchor: ListAnchor }
  core: { query: string; filter: 'all' | 'unlearned' | 'learning' | 'mastered'; batchSize: number; page: number; anchor: ListAnchor }
}
