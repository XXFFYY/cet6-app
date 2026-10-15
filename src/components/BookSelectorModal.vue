<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { BookOpen, Check, Plus, Trash2, Upload, X } from 'lucide-vue-next'
import { useStudySheet } from '../composables/useStudySheet'
import { getVocabularyBookProgress, importCustomBook, listVocabularyBooks, type BookMeta, type BookProgress } from '../services/vocabularyBooks'

const props = defineProps<{ activeId:string; activeLearned:number; activeMastered:number; busy:boolean; selecting:string; error:string }>()
const emit = defineEmits<{ close:[]; 'select-book':[id:string]; 'delete-book':[id:string] }>()
const dialog = ref<HTMLElement|null>(null), section = ref<'builtin'|'custom'>('builtin')
const books = ref<BookMeta[]>([]), progress = ref<Record<string,BookProgress>>({})
const refreshing = ref(true), importing = ref(false), localError = ref(''), notice = ref('')
const name = ref(''), content = ref(''), fileInput = ref<HTMLInputElement|null>(null)
const locked = computed(() => props.busy || importing.value)
const visibleBooks = computed(() => books.value.filter(book => book.builtin === (section.value === 'builtin')))
const summary = (book:BookMeta):BookProgress => book.id===props.activeId ? {learned:props.activeLearned,mastered:props.activeMastered} : progress.value[book.id] || {learned:0,mastered:0}
const percent = (book:BookMeta) => Math.min(100, Math.round(summary(book).learned / book.wordCount * 100))
function close() { if(!locked.value)emit('close') }
useStudySheet(dialog, event => { if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close()} }, () => dialog.value?.querySelector<HTMLElement>('h2')?.focus(), () => {})
async function refresh() {
  refreshing.value=true
  try{books.value=await listVocabularyBooks();progress.value=await getVocabularyBookProgress(books.value)}
  catch(error){localError.value=error instanceof Error?error.message:'词书列表读取失败，请重试。'}
  finally{refreshing.value=false}
}
async function readFile(event:Event) {
  localError.value='';notice.value=''
  const file=(event.target as HTMLInputElement).files?.[0]
  if(!file)return
  if(!/\.(txt|csv|json)$/i.test(file.name)){localError.value='请选择 TXT、CSV 或 JSON 文件。';return}
  if(file.size>5_000_000){localError.value='文件请控制在 5 MB 以内。';return}
  importing.value=true
  try{content.value=await file.text();if(!name.value.trim())name.value=file.name.replace(/\.[^.]+$/,'');notice.value=`已读取 ${file.name}，确认名称后导入。`}
  catch{localError.value='文件读取失败，请重新选择。'}
  finally{importing.value=false}
}
async function importBook() {
  if(locked.value)return
  importing.value=true;localError.value='';notice.value=''
  try{
    const meta=await importCustomBook(name.value,content.value)
    await refresh();notice.value=`已导入「${meta.title}」· ${meta.wordCount} 词，点击词书即可开始学习。`
    name.value='';content.value='';if(fileInput.value)fileInput.value.value=''
  }catch(error){localError.value=error instanceof Error?error.message:'导入失败，请重试。'}
  finally{importing.value=false}
}
function remove(book:BookMeta) {
  if(locked.value)return
  if(confirm(`删除「${book.title}」及其学习进度？生词本中的收藏会保留。`)){localError.value='';notice.value='';emit('delete-book',book.id)}
}
onMounted(refresh)
defineExpose({refresh})
</script>

<template>
  <Teleport to="body">
    <div class="book-selector-overlay study-theme" @click.self="close">
      <section ref="dialog" class="book-selector" data-testid="book-selector" role="dialog" aria-modal="true" aria-labelledby="book-selector-title" :aria-busy="locked">
        <header class="selector-header"><div><h2 id="book-selector-title" tabindex="-1">更换词书</h2><p>选择要学习的词书</p></div><button type="button" class="icon-button" aria-label="关闭词书选择" :disabled="locked" @click="close"><X :size="20" aria-hidden="true" /></button></header>
        <div class="selector-sections" aria-label="词书分类"><button type="button" :aria-pressed="section==='builtin'" @click="section='builtin'">推荐词书</button><button type="button" :aria-pressed="section==='custom'" @click="section='custom'">自定义词书 / 导入</button></div>
        <div class="selector-scroll">
          <p v-if="localError||error" class="study-error" role="alert">{{ localError||error }}</p>
          <p v-if="notice" class="study-notice" role="status">{{ notice }}</p>
          <p v-if="refreshing" class="study-notice" role="status">正在读取词书…</p>
          <div class="selector-books">
            <article v-for="book in visibleBooks" :key="book.id" class="selector-book" :class="{active:activeId===book.id}" :data-book-id="book.id">
              <button type="button" class="select-book" :aria-label="`选择词书 ${book.title}`" :aria-current="activeId===book.id?'true':undefined" :disabled="locked||activeId===book.id" @click="emit('select-book',book.id)">
                <span class="selector-book-mark" aria-hidden="true"><BookOpen :size="22" /></span>
                <span class="selector-book-copy"><strong>{{ book.title }}</strong><span>{{ book.wordCount.toLocaleString() }} 词 · {{ book.description }}</span><span class="selector-progress-copy">已学 {{ summary(book).learned }} / {{ book.wordCount.toLocaleString() }} · 已掌握 {{ summary(book).mastered }}</span><span class="selector-progress-track" :aria-label="`已学 ${percent(book)}%`"><i :style="{width:`${percent(book)}%`}"></i></span></span>
                <span class="selector-current" v-if="activeId===book.id"><Check :size="16" aria-hidden="true" />正在学习</span><span class="selector-current" v-else-if="selecting===book.id">正在打开…</span>
              </button>
              <button v-if="!book.builtin" type="button" class="delete-book icon-button" :aria-label="`删除词书 ${book.title}`" :disabled="locked" @click="remove(book)"><Trash2 :size="17" aria-hidden="true" /></button>
            </article>
          </div>
          <template v-if="section==='custom'">
            <p v-if="!visibleBooks.length&&!refreshing" class="study-notice">还没有自定义词书。上传文件或粘贴词汇，创建自己的学习清单。</p>
            <form class="book-import" @submit.prevent="importBook">
              <h3><Plus :size="18" aria-hidden="true" />导入词书</h3>
              <label for="custom-book-name">词书名称</label><input id="custom-book-name" v-model="name" maxlength="100" :disabled="locked" placeholder="例如：我的易错词" required />
              <label class="upload-label" for="custom-book-file"><Upload :size="18" aria-hidden="true" />上传 TXT / CSV / JSON</label><input id="custom-book-file" ref="fileInput" type="file" accept=".txt,.csv,.json,text/plain,text/csv,application/json" :disabled="locked" @change="readFile" />
              <label for="custom-book-content">或粘贴词汇内容</label><textarea id="custom-book-content" v-model="content" rows="7" :disabled="locked" placeholder="每行一个词，或单词 + 释义：&#10;economy&#10;abandon 放弃&#10;也支持 CSV 与 JSON 词条数组。" required></textarea>
              <p class="import-hint">未填释义时查询本地词典；已有音标会自动补全。重复词合并，每本最多 20,000 个词条。</p>
              <button type="submit" class="study-button study-filled import-button" :disabled="locked||!name.trim()||!content.trim()"><span class="study-button-visual"><Upload :size="18" aria-hidden="true" />{{ importing?'正在导入…':'导入词书' }}</span></button>
            </form>
          </template>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.book-selector-overlay{position:fixed;inset:0;z-index:2500;display:grid;place-items:center;padding:16px;background:var(--study-scrim);}
.book-selector{width:min(640px,100%);max-height:calc(100dvh - 32px);display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--study-border);border-radius:24px;background:var(--study-surface);color:var(--study-label);}
.selector-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:20px 20px 12px;}.selector-header>div{min-width:0;}.selector-header h2{font:600 1.375rem/1.4 var(--study-font-serif);outline:none;}.selector-header p{margin-top:6px;font-size:.875rem;line-height:1.5;color:var(--study-secondary-label);}
.icon-button{min-width:44px;min-height:44px;flex-shrink:0;display:grid;place-items:center;border-radius:12px;color:var(--study-secondary-label);}
.selector-sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;padding:4px;margin:0 20px 12px;border-radius:12px;background:var(--study-surface-2);}.selector-sections button{min-height:44px;padding:8px;font-size:.875rem;line-height:1.5;border-radius:9px;overflow-wrap:anywhere;}.selector-sections [aria-pressed="true"]{background:var(--study-card);color:var(--study-link);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.06);}
.selector-scroll{overflow-y:auto;min-height:0;padding:0 20px 20px;overscroll-behavior:contain;}.selector-books{display:grid;gap:12px;margin-top:8px;}.selector-book{display:flex;align-items:center;min-width:0;border:1px solid var(--study-border);border-radius:16px;background:var(--study-card);}.selector-book.active{border-color:var(--study-brand);}.select-book{display:flex;flex-wrap:wrap;align-items:center;gap:12px;min-width:0;min-height:60px;flex:1;padding:16px;text-align:left;}.select-book:disabled{opacity:1;}.selector-book-mark{color:var(--study-link);flex-shrink:0;}.selector-book-copy{display:grid;gap:6px;min-width:0;flex:1 1 150px;overflow-wrap:anywhere;}.selector-book-copy strong{font-size:.9375rem;line-height:1.5;}.selector-book-copy>span{font-size:.8125rem;line-height:1.5;color:var(--study-secondary-label);}.selector-progress-track{display:block;height:4px;border-radius:4px;background:var(--study-fill);overflow:hidden;}.selector-progress-track i{display:block;height:100%;background:var(--study-brand);}.selector-current{display:flex;align-items:center;gap:4px;font-size:.75rem;line-height:1.5;color:var(--study-link);}.delete-book{margin-right:8px;}
.book-import{display:grid;gap:10px;margin-top:24px;padding-top:20px;border-top:1px solid var(--study-border);}.book-import h3{display:flex;gap:8px;align-items:center;font-size:1rem;line-height:1.5;margin-bottom:4px;}.book-import label{font-size:.875rem;line-height:1.5;}.book-import input:not([type="file"]),.book-import textarea{width:100%;min-width:0;min-height:44px;padding:12px;border:1px solid var(--study-border);border-radius:12px;background:var(--study-card);color:var(--study-label);font:inherit;font-size:.9375rem;line-height:1.5;}.book-import textarea{resize:vertical;}.book-import input[type="file"]{width:100%;min-width:0;min-height:44px;font-size:.8125rem;}.upload-label{display:flex;align-items:center;gap:8px;margin-top:6px;color:var(--study-link);}.import-hint,.study-notice,.study-error{font-size:.8125rem;line-height:1.5;overflow-wrap:anywhere;}.import-hint,.study-notice{color:var(--study-secondary-label);}.study-error{margin:12px 0;}.import-button{width:100%;min-height:50px;margin-top:4px;}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--study-focus);outline-offset:2px;}button:disabled{cursor:default;}
@media(max-width:350px){.book-selector-overlay{padding:10px;}.book-selector{max-height:calc(100dvh - 20px);border-radius:20px;}.selector-header{padding:16px 14px 12px;}.selector-sections{margin-inline:14px;}.selector-scroll{padding-inline:14px;}.select-book{padding:12px;gap:8px;}.selector-book-mark{display:none;}}
</style>
