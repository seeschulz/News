import 'dotenv/config'
import express from 'express'
import path from 'path'
import { fileURLToPath } from 'url'
import Anthropic from '@anthropic-ai/sdk'
import { Readability } from '@mozilla/readability'
import { JSDOM } from 'jsdom'
import Parser from 'rss-parser'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
app.use(express.json())

const client = new Anthropic()
const rssParser = new Parser({ timeout: 8000 })

const RSS_FEEDS = [
  { name: 'BBC News', url: 'http://feeds.bbci.co.uk/news/rss.xml' },
  { name: 'The Guardian', url: 'https://www.theguardian.com/world/rss' },
  { name: 'NPR', url: 'https://feeds.npr.org/1001/rss.xml' },
  { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
]

const ANALYSIS_SYSTEM_PROMPT = `You are a news context analyst. Your job is to help readers understand the full story behind a specific topic mentioned in a news article — the history, the players, the timeline, and why it matters.

You will be given an article and told which topic the reader wants to focus on. Analyze that specific topic in depth, drawing on both the article and your broader knowledge. Keep your language clear and accessible. Avoid jargon. Be factual and balanced.

For the timeline especially: be thorough. Go back to the true origins of the topic — the earliest relevant events, laws, movements, or decisions that set the stage. Then trace every significant development up through the present. Aim for 12 to 18 entries. Each entry should have a specific date or period and a substantive 1-2 sentence description of what happened and why it mattered. The timeline should tell the full arc of the story on its own.`

const SUBJECTS_TOOL: Anthropic.Tool = {
  name: 'provide_subjects',
  description: 'Extract the distinct topics or subjects the reader could learn more about from this article.',
  input_schema: {
    type: 'object' as const,
    properties: {
      article_title: {
        type: 'string',
        description: 'The title or headline of the article.',
      },
      subjects: {
        type: 'array',
        description: 'The 3-6 distinct topics, issues, or subjects covered or referenced in this article that a reader might want to explore in depth.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Short topic name (e.g. "Congressional stock trading ban").' },
            description: { type: 'string', description: 'One sentence explaining what this topic is and why it appears in the article.' },
          },
          required: ['name', 'description'],
        },
      },
    },
    required: ['article_title', 'subjects'],
  },
}

const ANALYSIS_TOOL: Anthropic.Tool = {
  name: 'provide_analysis',
  description: 'Provide a structured contextual analysis focused on a specific topic.',
  input_schema: {
    type: 'object' as const,
    properties: {
      immediate_story: {
        type: 'string',
        description: 'A clear 2-4 sentence summary of what the article says about this specific topic.',
      },
      background_context: {
        type: 'string',
        description: 'The broader context: history, prior events, and background a reader needs to fully understand this topic. 3-6 sentences.',
      },
      key_players: {
        type: 'array',
        description: 'The main people, organizations, or governments involved in this topic.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            role: { type: 'string', description: 'Their role in this topic.' },
          },
          required: ['name', 'role'],
        },
      },
      timeline: {
        type: 'array',
        description: 'A thorough chronological history of this topic, from its earliest origins to the present. Aim for 12-18 entries. Go back as far as necessary — relevant legislation, founding events, key decisions, turning points, escalations. Each entry should be specific and substantive. Do not lump multiple events together.',
        items: {
          type: 'object',
          properties: {
            period: { type: 'string', description: 'Specific date, month/year, or named period (e.g. "April 4, 2023", "Early 2020", "1978").' },
            event: { type: 'string', description: 'What happened and why it was significant. 1-3 sentences.' },
          },
          required: ['period', 'event'],
        },
      },
      broader_significance: {
        type: 'string',
        description: 'Why this topic matters — political, economic, social, or humanitarian implications. 2-4 sentences.',
      },
      what_to_watch: {
        type: 'array',
        description: 'The 3-5 most important things to follow as this topic develops.',
        items: { type: 'string' },
      },
    },
    required: ['immediate_story', 'background_context', 'key_players', 'timeline', 'broader_significance', 'what_to_watch'],
  },
}

async function fetchArticle(url: string): Promise<{ text: string; title: string }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  const response = await fetch(url, {
    signal: controller.signal,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
    },
  })
  clearTimeout(timeout)

  if (!response.ok) {
    throw Object.assign(new Error(`Could not fetch the article (HTTP ${response.status}). The site may block automated requests.`), { status: 400 })
  }

  const html = await response.text()
  const dom = new JSDOM(html, { url })
  const reader = new Readability(dom.window.document)
  const article = reader.parse()

  if (!article || !article.textContent.trim()) {
    throw Object.assign(new Error('Could not extract article content. The page may require a login or block automated access.'), { status: 400 })
  }

  return { text: article.textContent.slice(0, 50000), title: article.title || 'Untitled Article' }
}

app.get('/api/feeds', async (_req, res) => {
  type FeedItem = { title: string; url: string; source: string; pubDate: string; description: string }

  const results = await Promise.allSettled(
    RSS_FEEDS.map(async (feed): Promise<FeedItem[]> => {
      const parsed = await rssParser.parseURL(feed.url)
      return parsed.items.slice(0, 12).map(item => ({
        title: item.title || '',
        url: item.link || '',
        source: feed.name,
        pubDate: item.pubDate || item.isoDate || '',
        description: item.contentSnippet || '',
      }))
    })
  )

  const articles = results
    .filter((r): r is PromiseFulfilledResult<FeedItem[]> => r.status === 'fulfilled')
    .flatMap(r => r.value)
    .filter(a => a.title && a.url)
    .sort((a, b) => {
      if (!a.pubDate || !b.pubDate) return 0
      return new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime()
    })

  res.json({ articles })
})

app.post('/api/subjects', async (req, res) => {
  const { url } = req.body
  if (!url || typeof url !== 'string') {
    res.status(400).json({ error: 'A URL is required.' })
    return
  }

  let articleText: string
  let articleTitle: string

  try {
    const article = await fetchArticle(url)
    articleText = article.text
    articleTitle = article.title
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(400).json({ error: 'Request timed out. The site took too long to respond.' })
    } else {
      const status = (err as { status?: number }).status || 400
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to fetch the article.' })
    }
    return
  }

  try {
    const message = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      tools: [SUBJECTS_TOOL],
      tool_choice: { type: 'tool', name: 'provide_subjects' },
      messages: [
        {
          role: 'user',
          content: `Article title: ${articleTitle}\n\nArticle text:\n${articleText}\n\nIdentify the distinct topics or subjects in this article that a reader might want to explore in depth.`,
        },
      ],
    })

    const toolUse = message.content.find(block => block.type === 'tool_use')
    if (!toolUse || toolUse.type !== 'tool_use') {
      res.status(500).json({ error: 'Unexpected response from the model.' })
      return
    }

    res.json({ ...toolUse.input, articleText, articleTitle })
  } catch (err) {
    console.error('Claude API error:', err)
    res.status(500).json({ error: 'Subject extraction failed. Please try again.' })
  }
})

app.post('/api/analyze', async (req, res) => {
  const { articleText, articleTitle, subject } = req.body
  if (!articleText || !subject) {
    res.status(400).json({ error: 'Article text and subject are required.' })
    return
  }

  try {
    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      system: [
        {
          type: 'text',
          text: ANALYSIS_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      tools: [ANALYSIS_TOOL],
      tool_choice: { type: 'tool', name: 'provide_analysis' },
      messages: [
        {
          role: 'user',
          content: `Article title: ${articleTitle}\n\nArticle text:\n${articleText}\n\nThe reader wants to understand this specific topic: "${subject}"\n\nProvide a deep contextual analysis focused entirely on that topic.`,
        },
      ],
    })

    const toolUse = message.content.find(block => block.type === 'tool_use')
    if (!toolUse || toolUse.type !== 'tool_use') {
      res.status(500).json({ error: 'Unexpected response from the analysis model.' })
      return
    }

    res.json({ ...toolUse.input, subject, article_title: articleTitle })
  } catch (err) {
    console.error('Claude API error:', err)
    res.status(500).json({ error: 'Analysis failed. Please try again.' })
  }
})

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001

if (process.env.NODE_ENV === 'production') {
  const distPath = path.join(__dirname, '../dist')
  app.use(express.static(distPath))
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'))
  })
}

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`)
})
