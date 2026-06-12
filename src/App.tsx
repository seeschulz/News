import { useState, useEffect } from 'react'
import { Search, Loader2, AlertCircle, ChevronRight, ArrowLeft } from 'lucide-react'

interface Subject {
  name: string
  description: string
}

interface KeyPlayer {
  name: string
  role: string
}

interface TimelineEvent {
  period: string
  event: string
}

interface Analysis {
  subject: string
  article_title: string
  immediate_story: string
  background_context: string
  key_players: KeyPlayer[]
  timeline: TimelineEvent[]
  broader_significance: string
  what_to_watch: string[]
}

interface FeedArticle {
  title: string
  url: string
  source: string
  pubDate: string
  description: string
}

type FeedState =
  | { status: 'loading' }
  | { status: 'ready'; articles: FeedArticle[] }
  | { status: 'error' }

type State =
  | { status: 'idle' }
  | { status: 'extracting' }
  | { status: 'selecting'; article_title: string; subjects: Subject[]; articleText: string; articleTitle: string }
  | { status: 'analyzing'; subject: string }
  | { status: 'done'; data: Analysis }
  | { status: 'error'; message: string }

function timeAgo(dateStr: string): string {
  if (!dateStr) return ''
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export default function App() {
  const [url, setUrl] = useState('')
  const [state, setState] = useState<State>({ status: 'idle' })
  const [feed, setFeed] = useState<FeedState>({ status: 'loading' })

  useEffect(() => {
    fetch('/api/feeds')
      .then(r => r.json())
      .then(data => setFeed({ status: 'ready', articles: data.articles }))
      .catch(() => setFeed({ status: 'error' }))
  }, [])

  async function analyzeUrl(targetUrl: string) {
    setState({ status: 'extracting' })
    try {
      const res = await fetch('/api/subjects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Something went wrong')
      setState({
        status: 'selecting',
        article_title: json.article_title,
        subjects: json.subjects,
        articleText: json.articleText,
        articleTitle: json.articleTitle,
      })
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : 'Unknown error' })
    }
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = url.trim()
    if (!trimmed) return
    await analyzeUrl(trimmed)
  }

  function handleFeedClick(article: FeedArticle) {
    setUrl(article.url)
    analyzeUrl(article.url)
  }

  async function handleSubjectSelect(subject: Subject, articleText: string, articleTitle: string) {
    setState({ status: 'analyzing', subject: subject.name })
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 120000)
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ articleText, articleTitle, subject: subject.name }),
        signal: controller.signal,
      })
      clearTimeout(timeout)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Something went wrong')
      const data: Analysis = {
        subject: json.subject ?? subject.name,
        article_title: json.article_title ?? articleTitle,
        immediate_story: json.immediate_story ?? '',
        background_context: json.background_context ?? '',
        broader_significance: json.broader_significance ?? '',
        key_players: Array.isArray(json.key_players) ? json.key_players : [],
        timeline: Array.isArray(json.timeline) ? json.timeline : [],
        what_to_watch: Array.isArray(json.what_to_watch) ? json.what_to_watch : [],
      }
      setState({ status: 'done', data })
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setState({ status: 'error', message: 'Analysis timed out. Please try again.' })
      } else {
        setState({ status: 'error', message: err instanceof Error ? err.message : 'Unknown error' })
      }
    }
  }

  function reset() {
    setState({ status: 'idle' })
    setUrl('')
  }

  // ── Split-screen results view ──────────────────────────────────────────────
  if (state.status === 'done') {
    return (
      <div className="h-screen flex flex-col bg-white overflow-hidden">

        {/* Top bar */}
        <header className="flex-none flex items-center justify-between px-8 py-4 border-b border-gray-200">
          <div className="min-w-0">
            <p className="text-xs text-gray-400 uppercase tracking-widest font-medium truncate mb-0.5">
              {state.data.article_title}
            </p>
            <h1 className="text-lg font-bold text-gray-900 truncate leading-tight">
              {state.data.subject}
            </h1>
          </div>
          <button
            onClick={reset}
            className="ml-8 shrink-0 flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-700 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            New article
          </button>
        </header>

        {/* Panels */}
        <div className="flex-1 flex overflow-hidden">

          {/* Left — Overview */}
          <div className="w-1/2 border-r border-gray-200 overflow-y-auto">
            <div className="px-8 py-8 max-w-prose">

              <OverviewSection title="What Happened">
                <p className="text-gray-700 leading-relaxed">{state.data.immediate_story}</p>
              </OverviewSection>

              <OverviewSection title="Why It Matters">
                <p className="text-gray-700 leading-relaxed">{state.data.broader_significance}</p>
              </OverviewSection>

              <OverviewSection title="Background & Context">
                <p className="text-gray-700 leading-relaxed">{state.data.background_context}</p>
              </OverviewSection>

              {state.data.key_players.length > 0 && (
                <OverviewSection title="Key Players">
                  <div className="space-y-4">
                    {state.data.key_players.map((p, i) => (
                      <div key={i}>
                        <p className="font-semibold text-gray-900">{p.name}</p>
                        <p className="text-gray-600 text-sm leading-relaxed mt-0.5">{p.role}</p>
                      </div>
                    ))}
                  </div>
                </OverviewSection>
              )}

              {state.data.what_to_watch.length > 0 && (
                <OverviewSection title="What to Watch">
                  <ul className="space-y-2">
                    {state.data.what_to_watch.map((item, i) => (
                      <li key={i} className="flex gap-3 text-gray-700 leading-relaxed">
                        <span className="text-gray-300 shrink-0 mt-1">—</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </OverviewSection>
              )}

            </div>
          </div>

          {/* Right — Timeline */}
          <div className="w-1/2 overflow-y-auto bg-white">
            <div className="px-8 py-8">

              <p className="text-xs text-gray-400 uppercase tracking-widest font-semibold mb-8">
                Timeline
              </p>

              <div>
                {state.data.timeline.map((item, i) => (
                  <div key={i}>
                    <div className="flex gap-5 py-6">
                      <div className="w-28 shrink-0 pt-0.5">
                        <span className="text-xs font-bold text-red-600 uppercase tracking-wide leading-snug">
                          {item.period}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-gray-800 leading-relaxed text-[15px]">{item.event}</p>
                      </div>
                    </div>
                    {i < state.data.timeline.length - 1 && (
                      <div className="border-t border-gray-100 ml-[8.25rem]" />
                    )}
                  </div>
                ))}
              </div>

            </div>
          </div>

        </div>
      </div>
    )
  }

  // ── Single-column flow (idle / selecting / loading / error) ───────────────
  return (
    <div className="min-h-screen bg-white text-gray-900">
      <div className="max-w-2xl mx-auto px-6 py-16">

        {/* Header */}
        <div className="mb-10">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-1 h-5 bg-red-600" />
            <span className="text-xs font-bold uppercase tracking-widest text-gray-500">News Context</span>
          </div>
          <h1 className="text-3xl font-bold text-gray-900 leading-tight mb-2">
            Understand the full story.
          </h1>
          <p className="text-gray-500">Paste a link or pick a headline to explore the history, players, and context behind any story.</p>
        </div>

        {/* URL input */}
        {(state.status === 'idle' || state.status === 'extracting' || state.status === 'error') && (
          <form onSubmit={handleUrlSubmit} className="flex gap-2 mb-8">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="url"
                value={url}
                onChange={e => setUrl(e.target.value)}
                placeholder="Paste article URL…"
                required
                className="w-full border border-gray-300 rounded-lg pl-9 pr-4 py-3 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-500 focus:ring-1 focus:ring-gray-500 transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={state.status === 'extracting'}
              className="bg-gray-900 text-white font-medium text-sm px-5 py-3 rounded-lg hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
            >
              {state.status === 'extracting' ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Reading</>
              ) : (
                <>Go <ChevronRight className="w-4 h-4" /></>
              )}
            </button>
          </form>
        )}

        {/* Error */}
        {state.status === 'error' && (
          <div className="flex gap-3 items-start border border-red-200 bg-red-50 rounded-lg p-4 text-red-700 text-sm mb-8">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{state.message}</span>
          </div>
        )}

        {/* Loading — extracting subjects */}
        {state.status === 'extracting' && (
          <div className="flex items-center gap-3 text-gray-500 py-8">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Reading the article…</span>
          </div>
        )}

        {/* Subject selection */}
        {state.status === 'selecting' && (
          <div>
            <div className="flex items-center justify-between mb-5">
              <p className="text-sm font-semibold text-gray-900">What do you want to understand?</p>
              <button onClick={reset} className="text-xs text-gray-400 hover:text-gray-700 transition-colors flex items-center gap-1">
                <ArrowLeft className="w-3 h-3" /> Back
              </button>
            </div>
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
              {state.subjects.map((subject, i) => (
                <button
                  key={i}
                  onClick={() => handleSubjectSelect(subject, state.articleText, state.articleTitle)}
                  className="w-full text-left px-5 py-4 hover:bg-gray-50 transition-colors group flex items-start justify-between gap-4"
                >
                  <div>
                    <p className="font-semibold text-gray-900 text-sm mb-1">{subject.name}</p>
                    <p className="text-gray-500 text-sm leading-relaxed">{subject.description}</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-gray-500 shrink-0 mt-1 transition-colors" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Loading — analyzing */}
        {state.status === 'analyzing' && (
          <div className="py-12">
            <div className="flex items-center gap-3 text-gray-500 mb-3">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-sm">Building context…</span>
            </div>
            <p className="text-xs text-gray-400 ml-8">
              Researching <span className="font-medium text-gray-600">"{state.subject}"</span> — this takes about 20 seconds.
            </p>
          </div>
        )}

        {/* RSS Feed */}
        {state.status === 'idle' && (
          <div>
            <div className="flex items-center gap-3 mb-5">
              <div className="flex-1 border-t border-gray-100" />
              <span className="text-xs text-gray-400 uppercase tracking-widest font-medium">Latest Headlines</span>
              <div className="flex-1 border-t border-gray-100" />
            </div>

            {feed.status === 'loading' && (
              <div className="flex items-center gap-2 text-gray-400 text-sm py-4">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading headlines…
              </div>
            )}

            {feed.status === 'error' && (
              <p className="text-sm text-gray-400">Could not load headlines.</p>
            )}

            {feed.status === 'ready' && (
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
                {feed.articles.map((article, i) => (
                  <button
                    key={i}
                    onClick={() => handleFeedClick(article)}
                    className="w-full text-left px-5 py-4 hover:bg-gray-50 transition-colors group flex items-start justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-bold text-red-600 uppercase tracking-wide">{article.source}</span>
                        {article.pubDate && (
                          <span className="text-xs text-gray-400">{timeAgo(article.pubDate)}</span>
                        )}
                      </div>
                      <p className="text-sm font-medium text-gray-900 leading-snug">{article.title}</p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-gray-500 shrink-0 mt-1 transition-colors" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  )
}

function OverviewSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-0.5 h-4 bg-red-600 shrink-0" />
        <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500">{title}</h2>
      </div>
      <div className="pl-3.5">
        {children}
      </div>
    </div>
  )
}
