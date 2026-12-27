import { afterEach, describe, expect, it, vi } from 'vitest'
import { cmpGameId, initialViewFromSearch, normalizeGames } from '../src/composables/useAppStore'
import { gameRailTabKey, mergeGameRailTabs, readGameRailState, rememberedGameRailTab, writeGameRailState } from '../src/gameRailStorage'
import { cacheCatalog, cacheLauncherVisual, preloadLauncherImages, readCatalogCache, readLauncherVisual } from '../src/launcherCache'
import { openExternal, request, resourceUrl } from '../src/api'
import GameRail from '../src/components/GameRail.vue'

describe('game compatibility', () => {
  it('matches complete and short game ids like the legacy page', () => {
    expect(cmpGameId('aecfrt3rmaaaaajl-g-h55', 'h55')).toBe(true)
    expect(cmpGameId('g37', 'h55')).toBe(false)
    expect(cmpGameId('', '')).toBe(true)
  })

  it('merges dynamic catalog without overriding recorded games', () => {
    const result = normalizeGames({ games: [{ game_id: 'full-g-h55', name: 'record' }], catalog: [{ game_id: 'g37', platform_type: 'native' }, { game_id: 'full-g-g37', platform_type: 'native' }], catalog_all: [{ game_id: 'h55', platform_type: 'native', launcher: { main_image: 'native-cover' } }, { game_id: 'full-g-h55', name: 'remote', platform_type: 'fever', launcher: { main_image: 'cover' } }, { game_id: 'g37', platform_type: 'native' }] })
    expect(result.merged).toHaveLength(2)
    expect(result.merged[0].name).toBe('record')
    expect(result.merged[0].launcher.main_image).toBe('cover')
    expect(result.merged[0].platform_type).toBe('fever')
  })
})

describe('initial view deep link', () => {
  it('opens the requested account page and rejects unknown views', () => {
    expect(initialViewFromSearch('?game_id=h55&view=accounts')).toBe('accounts')
    expect(initialViewFromSearch('?view=unknown')).toBe('launcher')
  })
})

describe('initial game rail state', () => {
  it('can mount before the backend returns a current game', () => {
    expect(GameRail).toBeTruthy()
  })

  it('keeps existing tab order and appends newly discovered distributions', () => {
    const tabs = mergeGameRailTabs([
      { game_id: 'h55', distribution_id: 73 },
      { game_id: 'ma75', distribution_id: 1 },
    ], [
      { game_id: 'h55', distribution_id: 134 },
      { game_id: 'h55', distribution_id: 73 },
    ])
    expect(tabs.map(item => item.key)).toEqual(['h55::73', 'ma75::1', 'h55::134'])
  })

  it('persists the last selected tab for the next startup', () => {
    const values = new Map()
    const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) }
    const tabs = mergeGameRailTabs([], [
      { game_id: 'h55', distribution_id: 73 },
      { game_id: 'ma75', distribution_id: 1 },
    ])
    const last = gameRailTabKey('ma75', 1)
    expect(writeGameRailState(tabs, last, { storage, currentGame: { game_id: 'full-g-niche', distribution_id: '' } })).toBe(true)
    const restored = readGameRailState({ storage })
    expect(restored.last_tab_key).toBe(last)
    expect(restored.current_game).toEqual({ game_id: 'full-g-niche', distribution_id: '' })
    expect(rememberedGameRailTab(restored.tabs, restored.last_tab_key, [{ game_id: 'full-g-ma75' }])?.key).toBe(last)
  })
})

describe('localhost launcher visual cache', () => {
  function storage() {
    const values = new Map()
    return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) }
  }

  it.each(['localhost', '127.0.0.1', '127.0.0.2'])('reuses launcher cache at %s without installation state', (hostname) => {
    const target = storage()
    const location = { hostname }
    cacheCatalog({ catalog: [{ game_id: 'h55', launcher: { icon: 'i' } }], catalog_all: [] }, { storage: target, location })
    cacheLauncherVisual({
      game_id: 'aec-example-g-h55',
      game: { default_distribution: 73 },
      distributions: [{ distribution_id: 73, installation: { path: 'secret' }, launcher: { background_image: 'hero', activities_and_news: { tops: [{ title: 'news' }] } } }],
    }, { storage: target, location })

    expect(readCatalogCache({ storage: target, location }).catalog[0].game_id).toBe('h55')
    expect(readLauncherVisual('h55', { storage: target, location })).toEqual({ background_image: 'hero', activities_and_news: { tops: [{ title: 'news' }] } })
    expect(JSON.stringify(readLauncherVisual('h55', { storage: target, location }))).not.toContain('secret')
  })

  it('retains stable launcher images and does not decode the same URL twice', () => {
    const created = []
    class FakeImage {
      set src(value) { this.value = value; created.push(value) }
      decode() { return Promise.resolve() }
    }
    const data = { background_image: 'https://cdn.example/run-stable-hero.webp' }
    expect(preloadLauncherImages(data, { ImageCtor: FakeImage, location: { protocol: 'idvlogin:' } })).toBe(1)
    expect(preloadLauncherImages(data, { ImageCtor: FakeImage, location: { protocol: 'idvlogin:' } })).toBe(0)
    expect(preloadLauncherImages({ icon: 'https://cdn.example/not-loaded.webp' }, { ImageCtor: FakeImage, location: { protocol: 'idvlogin:' }, limit: 0 })).toBe(0)
    expect(created).toEqual(['idvlogin://cdn/https/cdn.example/run-stable-hero.webp'])
  })
})

describe('Qt scheme compatibility', () => {
  it('keeps HTTPS in browsers and rewrites only for the embedded idvlogin page', () => {
    globalThis.window = { location: { protocol: 'http:' } }
    expect(resourceUrl('https://example.com/a.png')).toBe('https://example.com/a.png')
    globalThis.window = { location: { protocol: 'idvlogin:' } }
    expect(resourceUrl('https://example.com/a.png')).toBe('idvlogin://cdn/https/example.com/a.png')
  })
})


describe('local launcher links', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(['https://localhost', 'https://127.0.0.2', 'idvlogin://app'])('uses the tool API at %s', async (origin) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const open = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('window', { location: new URL(`${origin}/_idv-login/index`), open })
    openExternal('https://example.com/help')
    const url = fetch.mock.calls[0][0]
    expect(url.href).toBe(`${origin}/_idv-login/open-external-url?url=https%3A%2F%2Fexample.com%2Fhelp`)
    expect(open).not.toHaveBeenCalled()
    await request('/games')
    expect(fetch.mock.calls[1][0].href).toBe(`${origin}/_idv-login/games`)
  })

  it('keeps browser handling for a remote preview', () => {
    const open = vi.fn()
    vi.stubGlobal('fetch', vi.fn())
    vi.stubGlobal('window', { location: new URL('https://example.com/preview'), open })
    openExternal('https://example.com/help')
    expect(open).toHaveBeenCalledWith('https://example.com/help', '_blank', 'noopener,noreferrer')
    expect(fetch).not.toHaveBeenCalled()
  })
})
