// App.js — GoldSilver: Rate & Calculator (VibeCo)
// Phase 2+: Live IBJA rates · Calculator · Share · Light/Dark theme · Stocks watchlist.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  LayoutAnimation,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

// ---------- Data source ----------
const IBJA_WORKER_URL = 'https://ibja-rates.vibeco.workers.dev';
const SHARE_URL = 'https://ibja-rates.vibeco.workers.dev/install';

function mockData() {
  const j = () => 1 + (Math.random() - 0.5) * 0.004;
  return {
    date: null,
    session: 'MOCK',
    source: 'MOCK',
    current: {
      gold999: 158354 * j(),
      gold916: 145052 * j(),
      silver999: 267433 * j(),
      platinum999: 70432 * j(),
    },
    rates: {},
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchPricesLive() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(IBJA_WORKER_URL, {
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('Worker HTTP ' + res.status);
    const json = await res.json();
    return { ...json, fetchedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHistory(days = 7) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`${IBJA_WORKER_URL}/history?days=${days}`, {
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('History HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Sentiment & news for a specific metal (gold|silver|platinum)
async function fetchNews({ metal, symbol } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const q = symbol
      ? `symbol=${encodeURIComponent(symbol)}`
      : `metal=${encodeURIComponent(metal || 'gold')}`;
    const res = await fetch(`${IBJA_WORKER_URL}/news?${q}`, {
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('News HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Back-compat helper used by the bullion detail modal
async function fetchMetalNews(metal) {
  return fetchNews({ metal });
}

// USD -> INR FX rate (via worker, Yahoo source, ~5 min edge cache)
async function fetchUsdInr() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${IBJA_WORKER_URL}/fx?pair=USDINR`, {
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('FX HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Map metal-key (gold999/gold916/silver999/platinum999) → news endpoint metal
function metalKeyToNewsSlug(key) {
  if (!key) return 'gold';
  if (key.startsWith('silver')) return 'silver';
  if (key.startsWith('platinum')) return 'platinum';
  return 'gold';
}

// ---------- Stocks data source ----------
async function fetchStockQuotes(symbols) {
  if (!symbols || symbols.length === 0) return { quotes: [] };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const qs = encodeURIComponent(symbols.join(','));
    const res = await fetch(`${IBJA_WORKER_URL}/stock?symbols=${qs}`, {
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('Stock HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchStocks(query, region = 'india') {
  const q = (query || '').trim();
  if (q.length < 2) return { results: [] };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(
      `${IBJA_WORKER_URL}/search?q=${encodeURIComponent(q)}&region=${encodeURIComponent(region)}`,
      { signal: ctrl.signal, headers: { accept: 'application/json' } }
    );
    if (!res.ok) throw new Error('Search HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const WATCHLIST_KEYS = {
  india: '@bullion_tracker:watchlist:v1',
  usa: '@bullion_tracker:watchlist_us:v1',
};

async function loadWatchlist(region) {
  try {
    const raw = await AsyncStorage.getItem(WATCHLIST_KEYS[region]);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function saveWatchlist(region, symbols) {
  try {
    await AsyncStorage.setItem(WATCHLIST_KEYS[region], JSON.stringify(symbols));
  } catch {}
}

// ---------- Helpers ----------
function formatIndianNumber(n) {
  if (n == null || isNaN(n)) return '0';
  const negative = n < 0;
  let s = Math.abs(n).toFixed(0);
  if (s.length <= 3) return (negative ? '-' : '') + s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (negative ? '-' : '') + grouped + ',' + last3;
}
function formatIndianDecimal(n, digits = 2) {
  if (n == null || isNaN(n)) return '0';
  const negative = n < 0;
  const abs = Math.abs(n);
  const intPart = Math.floor(abs);
  const decPart = (abs - intPart).toFixed(digits).slice(2);
  return (
    (negative ? '-' : '') +
    formatIndianNumber(intPart) +
    (digits > 0 ? '.' + decPart : '')
  );
}
const inr = (n) => '₹' + formatIndianNumber(Math.round(n));
const inr2 = (n) => '₹' + formatIndianDecimal(n, 2);
function timeAgo(iso) {
  if (!iso) return '—';
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}
function clockIST(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '—';
  }
}
function deriveGold(per10g) {
  if (per10g == null) return null;
  return { perGram: per10g / 10, perStandard: per10g, label: 'per 10 grams' };
}
function deriveSilver(perKg) {
  if (perKg == null) return null;
  return { perGram: perKg / 1000, perStandard: perKg, label: 'per kilogram' };
}

// "22/05/2026" or "2026-05-22" → "22 May"
const SHORT_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function shortDate(s) {
  if (!s) return null;
  let d, m;
  const a = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (a) { d = parseInt(a[1], 10); m = parseInt(a[2], 10); }
  else {
    const b = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!b) return null;
    d = parseInt(b[3], 10); m = parseInt(b[2], 10);
  }
  if (!d || !m || m < 1 || m > 12) return null;
  return `${d} ${SHORT_MONTHS[m - 1]}`;
}

// ---------- Themes (Soft pastel / neumorphic) ----------
const themes = {
  dark: {
    // "Mint" — default soft pastel
    bg: '#ECF0F3',
    headerBg: '#ECF0F3',
    headerBorder: 'transparent',
    card: '#ECF0F3',
    cardDivider: '#D9DEE3',
    title: '#2C3E50',
    titleAccent: '#4FD1C5',
    text: '#2C3E50',
    sub: '#7A8896',
    muted: '#9AA5B1',
    fade: '#B7BFC8',
    inputBg: '#ECF0F3',
    inputBorder: '#D9DEE3',
    button: '#ECF0F3',
    buttonBorder: '#D9DEE3',
    buttonText: '#4FD1C5',
    primary: '#4FD1C5',
    primaryText: '#FFFFFF',
    warnBg: '#FFF4E6',
    warnBorder: '#F0B27A',
    warnTitle: '#B9770E',
    warnBody: '#7E5109',
    shadowLight: '#FFFFFF',
    shadowDark: '#A3B1C6',
    glow: '#4FD1C5',
  },
  light: {
    // "Blush" — even softer cream/peach variant
    bg: '#F8F1EC',
    headerBg: '#F8F1EC',
    headerBorder: 'transparent',
    card: '#F8F1EC',
    cardDivider: '#E8DDD4',
    title: '#3D2E2A',
    titleAccent: '#E8917C',
    text: '#3D2E2A',
    sub: '#8E776E',
    muted: '#B0998F',
    fade: '#CFBBAF',
    inputBg: '#F8F1EC',
    inputBorder: '#E8DDD4',
    button: '#F8F1EC',
    buttonBorder: '#E8DDD4',
    buttonText: '#E8917C',
    primary: '#E8917C',
    primaryText: '#FFFFFF',
    warnBg: '#FFF4E6',
    warnBorder: '#F0B27A',
    warnTitle: '#B9770E',
    warnBody: '#7E5109',
    shadowLight: '#FFFFFF',
    shadowDark: '#C9B5A9',
    glow: '#E8917C',
  },
  night: {
    // True dark — deep slate with mint accent
    bg: '#11151C',
    headerBg: '#11151C',
    headerBorder: 'transparent',
    card: '#1A2029',
    cardDivider: '#2A3340',
    title: '#E8EEF5',
    titleAccent: '#5EEAD4',
    text: '#E8EEF5',
    sub: '#A6B1C0',
    muted: '#7B8898',
    fade: '#5A6675',
    inputBg: '#1A2029',
    inputBorder: '#2A3340',
    button: '#1A2029',
    buttonBorder: '#2A3340',
    buttonText: '#5EEAD4',
    primary: '#5EEAD4',
    primaryText: '#0B0F14',
    warnBg: '#2A2418',
    warnBorder: '#8A6A2A',
    warnTitle: '#F4C97A',
    warnBody: '#E6C188',
    shadowLight: '#222A36',
    shadowDark: '#05080C',
    glow: '#5EEAD4',
  },
};

// Theme cycle: bright (mint) → white (blush) → night (dark)
const TABS = [
  { key: 'bullion', icon: '🥇', label: 'Bullion' },
  { key: 'india',   icon: '📈', label: 'India'   },
  { key: 'usa',     icon: '📊', label: 'USA'     },
];

const THEME_ORDER = ['dark', 'light', 'night'];
const THEME_ICON = { dark: '🌤️', light: '🌙', night: '☀️' };
const nextTheme = (name) => {
  const i = THEME_ORDER.indexOf(name);
  return THEME_ORDER[(i + 1) % THEME_ORDER.length];
};

// Enable smooth layout animations on Android (iOS has them by default)
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// ---------- Fluidity helpers ----------

// Smoothly tweens between numeric values — the signature Robinhood feel.
function AnimatedNumber({ value, format, style, duration = 700 }) {
  const safe = typeof value === 'number' && !isNaN(value) ? value : null;
  const anim = useRef(new Animated.Value(safe ?? 0)).current;
  const prev = useRef(safe ?? 0);
  const [display, setDisplay] = useState(safe ?? 0);

  useEffect(() => {
    if (safe == null) return;
    if (prev.current === safe) return;
    const id = anim.addListener(({ value: v }) => setDisplay(v));
    Animated.timing(anim, {
      toValue: safe,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(() => {
      prev.current = safe;
    });
    return () => anim.removeListener(id);
  }, [safe, anim, duration]);

  if (safe == null) return <Text style={style}>{format(null)}</Text>;
  return <Text style={style}>{format(display)}</Text>;
}

// Tactile springy press: scales down on press, springs back on release.
function PressableScale({
  onPress,
  style,
  containerStyle,
  children,
  hitSlop,
  disabled,
  scaleTo = 0.97,
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const handlePressIn = () => {
    Animated.spring(scale, {
      toValue: scaleTo,
      useNativeDriver: true,
      friction: 7,
      tension: 180,
    }).start();
  };
  const handlePressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      friction: 5,
      tension: 160,
    }).start();
  };
  return (
    <Pressable
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      hitSlop={hitSlop}
      disabled={disabled}
      style={containerStyle}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}

// ---------- UI ----------
function Sparkline({ t, series, accent }) {
  const progress = useRef(new Animated.Value(0)).current;
  const seriesKey = series ? series.join(',') : '';
  useEffect(() => {
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration: 650,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [seriesKey, progress]);

  // series: array of numeric prices, oldest first
  if (!series || series.length < 2) {
    return (
      <View style={s(t).sparkEmpty}>
        <Text style={s(t).sparkEmptyText}>
          {series && series.length === 1
            ? 'Building 7-day history… 1 point so far'
            : 'Building 7-day history…'}
        </Text>
      </View>
    );
  }
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = max - min || 1;
  const first = series[0];
  const last = series[series.length - 1];
  const change = last - first;
  const pct = (change / first) * 100;
  const up = change >= 0;
  const trendColor = up ? '#3FB984' : '#E15A5A';
  return (
    <View style={s(t).sparkWrap}>
      <View style={s(t).sparkBars}>
        {series.map((v, i) => {
          const h = 6 + ((v - min) / range) * 28;
          const animH = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, h],
          });
          return (
            <Animated.View
              key={i}
              style={[
                s(t).sparkBar,
                { height: animH, backgroundColor: accent + 'AA' },
              ]}
            />
          );
        })}
      </View>
      <View style={s(t).sparkMeta}>
        <Text style={s(t).sparkLabel}>7-DAY</Text>
        <Text style={[s(t).sparkChange, { color: trendColor }]}>
          {up ? '▲' : '▼'} {up ? '+' : ''}{formatIndianDecimal(pct, 2)}%
        </Text>
      </View>
    </View>
  );
}

function StockSparkline({ t, series, accentUp, accentDown }) {
  if (!series || series.length < 2) {
    return <View style={s(t).stockSparkPlaceholder} />;
  }
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = max - min || 1;
  const up = series[series.length - 1] >= series[0];
  const color = up ? accentUp : accentDown;
  return (
    <View style={s(t).stockSparkBars}>
      {series.map((v, i) => {
        const h = 6 + ((v - min) / range) * 22;
        return (
          <View
            key={i}
            style={[s(t).stockSparkBar, { height: h, backgroundColor: color + 'BB' }]}
          />
        );
      })}
    </View>
  );
}

function StockCard({ t, quote, onRemove, onPress }) {
  const up = (quote.change ?? 0) >= 0;
  const trendColor = up ? '#3FB984' : '#E15A5A';
  // Pick currency symbol from the quote (USD → $, INR → ₹, etc.)
  const currencySymbols = { USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥' };
  const symbol = currencySymbols[quote.currency] || (quote.currency ? quote.currency + ' ' : '₹');
  const fmtPrice = (v) =>
    v == null || isNaN(v) ? '—' : `${symbol}${formatIndianDecimal(v, 2)}`;
  const fmtChange = (v) =>
    v == null || isNaN(v)
      ? '—'
      : `${v >= 0 ? '+' : ''}${formatIndianDecimal(v, 2)} (${v >= 0 ? '+' : ''}${formatIndianDecimal(quote.changePct ?? 0, 2)}%)`;
  return (
    <PressableScale onPress={onPress} style={s(t).stockCard}>
      <View style={s(t).stockTopRow}>
        <View style={{ flex: 1, paddingRight: 10 }}>
          <Text style={s(t).stockSymbol} numberOfLines={1}>
            {quote.symbol.replace(/\.(NS|BO)$/, '')}
            <Text style={s(t).stockExchange}>
              {' '}
              · {quote.symbol.endsWith('.NS') ? 'NSE' : quote.symbol.endsWith('.BO') ? 'BSE' : (quote.exchange || '')}
            </Text>
          </Text>
          <Text style={s(t).stockName} numberOfLines={1}>
            {quote.name || quote.symbol}
          </Text>
        </View>
        <Pressable
          onPress={() => onRemove(quote.symbol)}
          hitSlop={10}
          style={s(t).stockRemoveBtn}
        >
          <Text style={s(t).stockRemoveText}>✕</Text>
        </Pressable>
      </View>
      <View style={s(t).stockMidRow}>
        <View style={{ flex: 1 }}>
          <AnimatedNumber value={quote.price} format={fmtPrice} style={s(t).stockPrice} />
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
            <Text style={[s(t).stockChange, { color: trendColor, marginRight: 4 }]}>
              {up ? '▲' : '▼'}
            </Text>
            <AnimatedNumber
              value={quote.change}
              format={fmtChange}
              style={[s(t).stockChange, { color: trendColor }]}
            />
          </View>
        </View>
        <StockSparkline
          t={t}
          series={quote.series}
          accentUp="#3FB984"
          accentDown="#E15A5A"
        />
      </View>
      {quote.error ? (
        <Text style={s(t).stockError}>Couldn't load: {quote.error}</Text>
      ) : (
        <Text style={s(t).stockTapHint}>Tap for chart, sentiment & news →</Text>
      )}
    </PressableScale>
  );
}

function MetalCard({ t, name, emoji, accent, perGram, perStandardLabel, perStandard, history, asOfLabel, onPress }) {
  return (
    <PressableScale onPress={onPress} style={s(t).card}>
      <View style={s(t).cardHeader}>
        <View style={[s(t).emojiBubble, { backgroundColor: accent + '22' }]}>
          <Text style={s(t).cardEmoji}>{emoji}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s(t).cardTitle}>{name}</Text>
          <Text style={s(t).cardSubLabel}>{perStandardLabel}</Text>
        </View>
        {onPress ? <Text style={[s(t).cardChevron, { color: t.muted }]}>›</Text> : null}
      </View>
      <AnimatedNumber value={perStandard} format={inr} style={s(t).bigPrice} />
      {asOfLabel ? (
        <Text style={s(t).asOfLabel}>{asOfLabel}</Text>
      ) : null}
      <Sparkline t={t} series={history} accent={accent} />
      <View style={s(t).divider} />
      <View style={s(t).row}>
        <Text style={s(t).rowLabel}>Per gram</Text>
        <AnimatedNumber value={perGram} format={inr2} style={s(t).rowValue} />
      </View>
      {onPress ? (
        <Text style={s(t).tapHint}>Tap for trend, city prices, sentiment & news →</Text>
      ) : null}
    </PressableScale>
  );
}

function Calculator({ t, current }) {
  const [grams, setGrams] = useState('10');
  const [purityKey, setPurityKey] = useState('gold916');
  const [productType, setProductType] = useState('jewellery'); // 'jewellery' | 'coin'
  const [makingPct, setMakingPct] = useState('12');

  const options = [
    { key: 'gold999', label: '24K (999)', perGram: current?.gold999 ? current.gold999 / 10 : null },
    { key: 'gold916', label: '22K (916)', perGram: current?.gold916 ? current.gold916 / 10 : null },
    { key: 'silver999', label: 'Silver', perGram: current?.silver999 ? current.silver999 / 1000 : null },
  ].filter((o) => o.perGram != null);

  const selected = options.find((o) => o.key === purityKey) || options[0];
  const w = parseFloat(grams);
  const value = selected && w > 0 ? selected.perGram * w : 0;
  const isCoin = productType === 'coin';
  const mPct = isCoin
    ? 0
    : Math.max(0, Math.min(100, parseFloat(makingPct) || 0));
  const making = value * (mPct / 100);
  const gstMetal = value * 0.03;                       // 3% GST on metal (always)
  const gstMaking = isCoin ? 0 : making * 0.05;        // 5% GST on making (jewellery only)
  const total = value + making + gstMetal + gstMaking;

  const productOptions = [
    { key: 'jewellery', label: '💍 Jewellery' },
    { key: 'coin',      label: '🪙 Coin / Bar' },
  ];

  return (
    <View style={s(t).calcCard}>
      <Text style={s(t).calcTitle}>🧮 Quick value calculator</Text>

      <View style={s(t).calcInputRow}>
        <TextInput
          value={grams}
          onChangeText={(v) => setGrams(v.replace(/[^0-9.]/g, ''))}
          keyboardType="decimal-pad"
          placeholder="grams"
          placeholderTextColor={t.fade}
          style={s(t).calcInput}
        />
        <Text style={s(t).calcUnit}>grams</Text>
      </View>

      <View style={s(t).chipRow}>
        {options.map((o) => (
          <Pressable
            key={o.key}
            onPress={() => setPurityKey(o.key)}
            style={[
              s(t).chip,
              purityKey === o.key && { backgroundColor: t.primary, borderColor: t.primary },
            ]}
          >
            <Text
              style={[
                s(t).chipText,
                purityKey === o.key && { color: t.primaryText, fontWeight: '700' },
              ]}
            >
              {o.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Product type segmented control */}
      <View style={s(t).segmentRow}>
        {productOptions.map((p) => {
          const active = productType === p.key;
          return (
            <Pressable
              key={p.key}
              onPress={() => setProductType(p.key)}
              style={[s(t).segmentBtn, active && s(t).segmentBtnActive]}
            >
              <Text style={[s(t).segmentText, active && s(t).segmentTextActive]}>
                {p.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={s(t).calcResultBox}>
        <View style={s(t).row}>
          <Text style={s(t).rowLabel}>Metal value</Text>
          <Text style={s(t).rowValue}>{inr(value)}</Text>
        </View>

        {!isCoin && (
          <View style={s(t).makingRow}>
            <Text style={s(t).rowLabel}>+ Making charges</Text>
            <View style={s(t).makingInputWrap}>
              <TextInput
                value={makingPct}
                onChangeText={(v) => setMakingPct(v.replace(/[^0-9.]/g, '').slice(0, 5))}
                keyboardType="decimal-pad"
                placeholder="12"
                placeholderTextColor={t.fade}
                style={s(t).makingInput}
                selectTextOnFocus
              />
              <Text style={s(t).makingPct}>%</Text>
              <Text style={s(t).makingValue}>= {inr(making)}</Text>
            </View>
          </View>
        )}

        <View style={s(t).row}>
          <Text style={s(t).rowLabel}>+ GST on metal (3%)</Text>
          <Text style={s(t).rowValue}>{inr(gstMetal)}</Text>
        </View>
        {!isCoin && (
          <View style={s(t).row}>
            <Text style={s(t).rowLabel}>+ GST on making (5%)</Text>
            <Text style={s(t).rowValue}>{inr(gstMaking)}</Text>
          </View>
        )}

        <View style={s(t).divider} />
        <View style={s(t).row}>
          <Text style={[s(t).rowLabel, { fontSize: 15, fontWeight: '700', color: t.text }]}>
            You pay
          </Text>
          <Text style={s(t).bigPriceSmall}>{inr(total)}</Text>
        </View>
      </View>
      <Text style={s(t).subNote}>
        {isCoin
          ? '*Coins & bars: only 3% GST on metal value, no making charges.'
          : '*Jewellery: 3% GST on metal + 5% GST on making. Making typically 8–25%.'}
      </Text>
    </View>
  );
}

// Bigger sparkline used inside the detail modal.
// `points` is an array of { date, session, value }.
function DetailChart({ t, points, accent, label }) {
  const [sel, setSel] = useState(null); // index of selected bar
  if (!points || points.length < 2) {
    return (
      <View style={s(t).detailChartEmpty}>
        <Text style={s(t).detailChartEmptyText}>
          {points && points.length === 1
            ? `Only 1 data point so far — ${label} chart will grow each day.`
            : `Building ${label} history… check back tomorrow.`}
        </Text>
      </View>
    );
  }
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const first = values[0];
  const last = values[values.length - 1];
  const change = last - first;
  const pct = (change / first) * 100;
  const up = change >= 0;
  const trendColor = up ? '#3FB984' : '#E15A5A';
  const selPoint = sel != null ? points[sel] : null;

  // Pick a few X-axis label indices: first, last, and a couple in-between.
  const labelIdx = (() => {
    const n = points.length;
    if (n <= 4) return points.map((_, i) => i);
    return [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1];
  })();

  return (
    <View>
      {/* Tooltip area — always reserved so layout doesn't jump */}
      <View style={s(t).chartTooltip}>
        {selPoint ? (
          <>
            <Text style={s(t).chartTooltipValue}>{inr(selPoint.value)}</Text>
            <Text style={s(t).chartTooltipMeta}>
              {shortDate(selPoint.date)}{selPoint.session ? `  ·  ${selPoint.session}` : ''}
            </Text>
          </>
        ) : (
          <Text style={s(t).chartTooltipHint}>Tap a bar to see the price</Text>
        )}
      </View>
      <View style={s(t).detailChartBars}>
        {points.map((p, i) => {
          const h = 10 + ((p.value - min) / range) * 100;
          const isSel = sel === i;
          return (
            <Pressable
              key={`${p.date}-${p.session}-${i}`}
              onPress={() => setSel(isSel ? null : i)}
              style={s(t).detailChartBarHit}
              hitSlop={2}
            >
              <View
                style={[
                  s(t).detailChartBar,
                  { height: h, backgroundColor: accent + (isSel ? 'FF' : 'CC') },
                  isSel && { borderWidth: 1.5, borderColor: t.text },
                ]}
              />
            </Pressable>
          );
        })}
      </View>
      {/* X-axis date labels */}
      <View style={s(t).chartXAxis}>
        {points.map((p, i) => (
          <Text
            key={`x-${i}`}
            style={[
              s(t).chartXAxisLabel,
              !labelIdx.includes(i) && { opacity: 0 },
            ]}
            numberOfLines={1}
          >
            {shortDate(p.date)}
          </Text>
        ))}
      </View>
      <View style={s(t).detailChartLegend}>
        <Text style={s(t).detailChartLegendLow}>Low {inr(min)}</Text>
        <Text style={[s(t).detailChartLegendChange, { color: trendColor }]}>
          {up ? '▲' : '▼'} {up ? '+' : ''}{formatIndianDecimal(pct, 2)}% over {label}
        </Text>
        <Text style={s(t).detailChartLegendHigh}>High {inr(max)}</Text>
      </View>
    </View>
  );
}

function SentimentBadge({ t, sentiment }) {
  const cfg = {
    BUY:   { bg: '#3FB984', label: 'BUY' },
    HOLD:  { bg: '#D4A14A', label: 'HOLD' },
    WATCH: { bg: '#7FB3D5', label: 'WATCH' },
    WAIT:  { bg: '#E15A5A', label: 'WAIT' },
  };
  const c = cfg[sentiment] || cfg.HOLD;
  return (
    <View style={[s(t).sentimentBadge, { backgroundColor: c.bg }]}>
      <Text style={s(t).sentimentBadgeText}>{c.label}</Text>
    </View>
  );
}

function TrendChip({ t, label, value }) {
  if (value == null || isNaN(value)) {
    return (
      <View style={s(t).trendChip}>
        <Text style={s(t).trendChipLabel}>{label}</Text>
        <Text style={s(t).trendChipValue}>—</Text>
      </View>
    );
  }
  const up = value >= 0;
  const color = up ? '#3FB984' : '#E15A5A';
  return (
    <View style={s(t).trendChip}>
      <Text style={s(t).trendChipLabel}>{label}</Text>
      <Text style={[s(t).trendChipValue, { color }]}>
        {up ? '+' : ''}{formatIndianDecimal(value, 2)}%
      </Text>
    </View>
  );
}

// ---- City-wise indicative retail rates ----
// IBJA publishes a single pan-India reference rate. What varies city-to-city
// is the local retail premium (octroi / local taxes / jeweller margin).
// These offsets are approximate, based on commonly observed retail premiums
// over IBJA. Treat as INDICATIVE only — actual jeweller prices vary.
const CITY_OFFSETS_BPS = [
  // bps = basis points = 0.01% over IBJA base
  { name: 'Mumbai',     bps: 0   },
  { name: 'Delhi',      bps: 5   },
  { name: 'Ahmedabad',  bps: 10  },
  { name: 'Bengaluru',  bps: 15  },
  { name: 'Chennai',    bps: 25  },
  { name: 'Hyderabad',  bps: 20  },
  { name: 'Kolkata',    bps: 15  },
  { name: 'Pune',       bps: 10  },
  { name: 'Jaipur',     bps: 12  },
  { name: 'Lucknow',    bps: 18  },
  { name: 'Kochi',      bps: 22  },
  { name: 'Coimbatore', bps: 25  },
];

function CityRates({ t, metal }) {
  const base = metal.perStandard;
  const isPerKg = (metal.perStandardLabel || '').includes('kilogram');
  const unitLabel = isPerKg ? '/ kg' : '/ 10g';

  // Compute prices and sort cheapest-first
  const rows = CITY_OFFSETS_BPS
    .map((c) => ({ ...c, price: base * (1 + c.bps / 10000) }))
    .sort((a, b) => a.price - b.price);

  const cheapest = rows[0];
  const costliest = rows[rows.length - 1];
  const spread = costliest.price - cheapest.price;

  const minBps = cheapest.bps;
  const maxBps = costliest.bps;
  const span = Math.max(maxBps - minBps, 1);

  return (
    <View>
      <View style={s(t).cityIntroCard}>
        <Text style={s(t).cityIntroTitle}>🏙  Indicative city rates</Text>
        <Text style={s(t).cityIntroBody}>
          IBJA publishes one pan-India reference rate. Local retail prices vary
          slightly due to octroi, state levies and jeweller margins.
        </Text>
      </View>

      {/* Spread summary band */}
      <View style={s(t).citySpreadCard}>
        <View style={s(t).citySpreadRow}>
          <View style={{ flex: 1 }}>
            <Text style={s(t).citySpreadLabel}>⭐ Cheapest</Text>
            <Text style={[s(t).citySpreadCity, { color: '#3FB984' }]}>{cheapest.name}</Text>
            <Text style={s(t).citySpreadPrice}>{inr(cheapest.price)}</Text>
          </View>
          <View style={s(t).citySpreadMiddle}>
            <Text style={s(t).citySpreadSpread}>spread</Text>
            <Text style={s(t).citySpreadAmount}>{inr(spread)}</Text>
            <Text style={s(t).citySpreadUnit}>{unitLabel}</Text>
          </View>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Text style={s(t).citySpreadLabel}>⚠️  Costliest</Text>
            <Text style={[s(t).citySpreadCity, { color: '#E15A5A' }]}>{costliest.name}</Text>
            <Text style={s(t).citySpreadPrice}>{inr(costliest.price)}</Text>
          </View>
        </View>
      </View>

      {/* Bubble grid */}
      <View style={s(t).bubbleGrid}>
        {rows.map((c, i) => {
          const k = (c.bps - minBps) / span; // 0..1
          const color = lerpHeat(k);
          const isMin = i === 0;
          const isMax = i === rows.length - 1;
          return (
            <CityBubble
              key={c.name}
              t={t}
              city={c}
              color={color}
              isMin={isMin}
              isMax={isMax}
              index={i}
            />
          );
        })}
      </View>

      <Text style={s(t).cityFooter}>
        *Excludes 3% GST and jeweller making charges (typically 8–25% on jewelry).
      </Text>
    </View>
  );
}

// Animated bubble tile with staggered scale-in
function CityBubble({ t, city, color, isMin, isMax, index }) {
  const scale = useRef(new Animated.Value(0.5)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, {
        toValue: 1,
        delay: index * 45,
        friction: 6,
        tension: 130,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        delay: index * 45,
        duration: 350,
        useNativeDriver: true,
      }),
    ]).start();
  }, [scale, opacity, index]);

  return (
    <Animated.View
      style={{
        width: '31.5%',
        marginBottom: 10,
        opacity,
        transform: [{ scale }],
      }}
    >
      <View
        style={[
          s(t).bubble,
          { backgroundColor: color + '1F', borderColor: color + '80' },
        ]}
      >
        {isMin ? <Text style={s(t).bubbleStar}>⭐</Text> : null}
        {isMax ? <Text style={s(t).bubbleStar}>⚠️</Text> : null}
        <Text style={[s(t).bubbleCity, { color }]} numberOfLines={1}>
          {city.name}
        </Text>
        <Text style={s(t).bubblePrice} numberOfLines={1}>
          {inr(city.price)}
        </Text>
        <Text style={s(t).bubbleDelta}>
          {city.bps === 0 ? 'base' : `+${(city.bps / 100).toFixed(2)}%`}
        </Text>
      </View>
    </Animated.View>
  );
}

// Interpolate green → amber → red based on a 0..1 input
function lerpHeat(k) {
  const clamp = Math.max(0, Math.min(1, k));
  const stops = [
    [0.0, [63, 185, 132]],   // green   #3FB984
    [0.5, [232, 169, 60]],   // amber   #E8A93C
    [1.0, [225, 90, 90]],    // red     #E15A5A
  ];
  let a = stops[0], b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (clamp >= stops[i][0] && clamp <= stops[i + 1][0]) {
      a = stops[i]; b = stops[i + 1]; break;
    }
  }
  const span = b[0] - a[0] || 1;
  const local = (clamp - a[0]) / span;
  const ch = (i) => Math.round(a[1][i] * (1 - local) + b[1][i] * local);
  const hex = (n) => n.toString(16).padStart(2, '0');
  return `#${hex(ch(0))}${hex(ch(1))}${hex(ch(2))}`;
}

function MetalDetailModal({ t, themeName, metal, history7, onClose }) {
  const [tab, setTab] = useState('chart'); // 'chart' | 'news' | 'cities'
  const [news, setNews] = useState(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState(null);

  const open = !!metal;

  useEffect(() => {
    if (!open) {
      setTab('chart');
      setNews(null);
      setNewsError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !metal?.key) return;
    let cancelled = false;
    const slug = metalKeyToNewsSlug(metal.key);
    setNewsLoading(true);
    setNewsError(null);
    fetchMetalNews(slug)
      .then((j) => { if (!cancelled) setNews(j); })
      .catch((e) => { if (!cancelled) setNewsError(String(e?.message || e)); })
      .finally(() => { if (!cancelled) setNewsLoading(false); });

    return () => { cancelled = true; };
  }, [open, metal?.key]);

  if (!open) {
    return <Modal visible={false} onRequestClose={onClose} />;
  }

  const points7 =
    history7?.points
      ?.map((p) => ({
        date: p.date,
        session: p.session,
        value: p.current?.[metal.key],
      }))
      .filter((x) => x.value != null) || [];
  const metalSlug = metalKeyToNewsSlug(metal.key);

  // Build per-day high/low rows for the last 7 trading days (group AM+PM by date).
  const dailyHL = (() => {
    const points = history7?.points || [];
    const byDate = new Map();
    for (const p of points) {
      const v = p.current?.[metal.key];
      if (v == null) continue;
      const d = p.date || p.key?.split(':')[1] || '';
      const row = byDate.get(d) || { date: d, vals: [] };
      row.vals.push(v);
      byDate.set(d, row);
    }
    const rows = Array.from(byDate.values()).map((r) => ({
      date: r.date,
      high: Math.max(...r.vals),
      low: Math.min(...r.vals),
    }));
    // Most recent first; cap at 7.
    rows.sort((a, b) => (a.date < b.date ? 1 : -1));
    return rows.slice(0, 7);
  })();

  return (
    <Modal
      visible={open}
      animationType="slide"
      transparent={false}
      onRequestClose={onClose}
    >
      <SafeAreaView style={s(t).safe}>
        <StatusBar
          barStyle={themeName === 'night' ? 'light-content' : 'dark-content'}
          backgroundColor={t.headerBg}
        />
        <View style={s(t).detailHeader}>
          <Pressable onPress={onClose} hitSlop={12} style={s(t).detailBackBtn}>
            <Text style={s(t).detailBackText}>‹ Back</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
        </View>

        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}>
          <View style={s(t).detailHero}>
            <View style={[s(t).emojiBubble, { backgroundColor: metal.accent + '22', width: 56, height: 56, borderRadius: 28 }]}>
              <Text style={{ fontSize: 30 }}>{metal.emoji}</Text>
            </View>
            <Text style={s(t).detailTitle}>{metal.name}</Text>
            <Text style={s(t).detailSub}>{metal.perStandardLabel}</Text>
            <Text style={s(t).detailPrice}>{inr(metal.perStandard)}</Text>
            <Text style={s(t).detailPerGram}>{inr2(metal.perGram)} per gram</Text>
          </View>

          {/* Tab switcher */}
          <View style={s(t).detailTabBar}>
            {[
              { key: 'chart',  label: '📈  Chart' },
              { key: 'news',   label: '📰  News' },
              { key: 'cities', label: '🏙  Cities' },
            ].map((tb) => (
              <PressableScale
                key={tb.key}
                containerStyle={{ flex: 1 }}
                onPress={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setTab(tb.key);
                }}
                style={[
                  s(t).detailTabBtn,
                  tab === tb.key && { backgroundColor: metal.accent + '22', borderColor: metal.accent },
                ]}
              >
                <Text
                  style={[
                    s(t).detailTabText,
                    tab === tb.key && { color: metal.accent, fontWeight: '800' },
                  ]}
                >
                  {tb.label}
                </Text>
              </PressableScale>
            ))}
          </View>

          {tab === 'chart' && (
            <>
              <View style={s(t).detailChartCard}>
                <DetailChart t={t} points={points7} accent={metal.accent} label="7 days" />
              </View>

              {dailyHL.length > 0 && (
                <View style={s(t).hlCard}>
                  <Text style={s(t).hlTitle}>7-day high / low ({metal.perStandardLabel.includes('kg') ? 'per kg' : 'per 10 g'})</Text>
                  <View style={s(t).hlHeaderRow}>
                    <Text style={[s(t).hlCell, s(t).hlHeader, { flex: 1.2 }]}>Date</Text>
                    <Text style={[s(t).hlCell, s(t).hlHeader, { flex: 1, textAlign: 'right' }]}>High</Text>
                    <Text style={[s(t).hlCell, s(t).hlHeader, { flex: 1, textAlign: 'right' }]}>Low</Text>
                  </View>
                  {dailyHL.map((r, i) => (
                    <View
                      key={r.date}
                      style={[
                        s(t).hlRow,
                        i === dailyHL.length - 1 && { borderBottomWidth: 0 },
                      ]}
                    >
                      <Text style={[s(t).hlCell, { flex: 1.2 }]}>{shortDate(r.date)}</Text>
                      <Text style={[s(t).hlCell, { flex: 1, textAlign: 'right', color: t.up, fontWeight: '700' }]}>
                        {inr(r.high)}
                      </Text>
                      <Text style={[s(t).hlCell, { flex: 1, textAlign: 'right', color: t.down, fontWeight: '700' }]}>
                        {inr(r.low)}
                      </Text>
                    </View>
                  ))}
                  <Text style={s(t).hlFoot}>Source: IBJA AM/PM published rates.</Text>
                </View>
              )}

              {/* City-wise indicative retail prices */}
              {(() => {
                const isSilver = metal.key === 'silver999';
                // Approximate regional retail variance vs IBJA national base.
                // These reflect typical jeweller pricing patterns (TN/AP heavier,
                // GJ slightly lighter). NOT live; clearly disclaimed below.
                const cities = [
                  { name: 'Mumbai',     offset: 0.000 },
                  { name: 'Delhi',      offset: 0.000 },
                  { name: 'Kolkata',    offset: 0.000 },
                  { name: 'Bangalore',  offset: 0.002 },
                  { name: 'Chennai',    offset: 0.004 },
                  { name: 'Hyderabad',  offset: 0.003 },
                  { name: 'Pune',       offset: 0.001 },
                  { name: 'Ahmedabad',  offset: -0.001 },
                ];
                const base = metal.perStandard;
                const withGst = base * 1.03;
                return (
                  <View style={s(t).cityCard}>
                    <Text style={s(t).cityTitle}>
                      City-wise indicative ({isSilver ? 'per kg' : 'per 10 g'})
                    </Text>
                    <Text style={s(t).citySubtitle}>
                      IBJA base + 3% GST. Excludes jeweller making charges.
                    </Text>
                    {cities.map((c, i) => {
                      const retail = withGst * (1 + c.offset);
                      return (
                        <View
                          key={c.name}
                          style={[
                            s(t).cityRow,
                            i === cities.length - 1 && { borderBottomWidth: 0 },
                          ]}
                        >
                          <Text style={s(t).cityName}>{c.name}</Text>
                          <Text style={s(t).cityValue}>{inr(retail)}</Text>
                        </View>
                      );
                    })}
                    <Text style={s(t).cityFoot}>
                      *Approximate. India uses one national IBJA base rate; small
                      regional offsets reflect typical local taxes & transport.
                      Final shop price varies by jeweller.
                    </Text>
                  </View>
                );
              })()}

              <View style={s(t).sentimentCard}>
                <View style={s(t).sentimentHeader}>
                  <Text style={s(t).sentimentTitle}>Market sentiment</Text>
                  {newsLoading ? (
                    <ActivityIndicator color={t.primary} size="small" />
                  ) : news ? (
                    <SentimentBadge t={t} sentiment={news.sentiment} />
                  ) : null}
                </View>
                {news?.reasoning ? (
                  <Text style={s(t).sentimentReasoning}>{news.reasoning}</Text>
                ) : newsError ? (
                  <Text style={s(t).sentimentReasoning}>Couldn't load sentiment ({newsError})</Text>
                ) : !newsLoading ? (
                  <Text style={s(t).sentimentReasoning}>Loading global futures momentum…</Text>
                ) : null}

                {news?.trend ? (
                  <View style={s(t).trendRow}>
                    <TrendChip t={t} label="1D"  value={news.trend.d1} />
                    <TrendChip t={t} label="7D"  value={news.trend.d7} />
                    <TrendChip t={t} label="30D" value={news.trend.d30} />
                  </View>
                ) : null}
                <Text style={s(t).sentimentNote}>
                  *Signal derived from global {metalSlug} futures price momentum (source: IBJA published rates and Yahoo Finance futures data). This is not investment, financial, tax or trading advice and is provided for informational purposes only. Prices and momentum can change rapidly. Please do your own research and consult a SEBI-registered advisor before making any investment decision.
                </Text>
              </View>
            </>
          )}

          {tab === 'news' && (
            <>
              <Text style={s(t).newsHeading}>📰  Latest news on {metal.name}</Text>
              {newsLoading ? (
                <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                  <ActivityIndicator color={t.primary} />
                </View>
              ) : news?.articles?.length ? (
                news.articles.map((a, i) => (
                  <Pressable
                    key={i}
                    onPress={() => { if (a.link) Linking.openURL(a.link).catch(() => {}); }}
                    style={s(t).newsItem}
                  >
                    <Text style={s(t).newsTitle} numberOfLines={3}>{a.title}</Text>
                    <Text style={s(t).newsMeta}>
                      {a.publisher || 'News'}{a.publishedAt ? ` · ${timeAgo(a.publishedAt)}` : ''}
                    </Text>
                  </Pressable>
                ))
              ) : (
                <Text style={s(t).newsEmpty}>No recent news found.</Text>
              )}
            </>
          )}

          {tab === 'cities' && (
            <CityRates t={t} metal={metal} />
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// Stock detail modal: chart, sentiment + 1D/7D/30D trend chips, news
function StockDetailModal({ t, themeName, quote, onClose }) {
  const open = !!quote;
  const [news, setNews] = useState(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState(null);

  useEffect(() => {
    if (!open) { setNews(null); setNewsError(null); return; }
    let cancelled = false;
    setNewsLoading(true);
    setNewsError(null);
    fetchNews({ symbol: quote.symbol })
      .then((j) => { if (!cancelled) setNews(j); })
      .catch((e) => { if (!cancelled) setNewsError(String(e?.message || e)); })
      .finally(() => { if (!cancelled) setNewsLoading(false); });
    return () => { cancelled = true; };
  }, [open, quote?.symbol]);

  if (!open) return <Modal visible={false} onRequestClose={onClose} />;

  const up = (quote.change ?? 0) >= 0;
  const accent = up ? '#3FB984' : '#E15A5A';
  const currencySymbols = { USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥' };
  const csym = currencySymbols[quote.currency] || (quote.currency ? quote.currency + ' ' : '₹');
  const displaySymbol = quote.symbol.replace(/\.(NS|BO)$/, '');

  return (
    <Modal visible={open} animationType="slide" transparent={false} onRequestClose={onClose}>
      <SafeAreaView style={s(t).safe}>
        <StatusBar
          barStyle={themeName === 'night' ? 'light-content' : 'dark-content'}
          backgroundColor={t.headerBg}
        />
        <View style={s(t).detailHeader}>
          <Pressable onPress={onClose} hitSlop={12} style={s(t).detailBackBtn}>
            <Text style={s(t).detailBackText}>‹ Back</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
        </View>

        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}>
          <View style={s(t).detailHero}>
            <Text style={s(t).detailTitle}>{displaySymbol}</Text>
            <Text style={s(t).detailSub} numberOfLines={2}>{quote.name || quote.symbol}</Text>
            <Text style={s(t).detailPrice}>
              {csym}{formatIndianDecimal(quote.price ?? 0, 2)}
            </Text>
            <Text style={[s(t).detailPerGram, { color: accent, fontWeight: '700' }]}>
              {up ? '▲' : '▼'} {up ? '+' : ''}{formatIndianDecimal(quote.change ?? 0, 2)}
              {' '}({up ? '+' : ''}{formatIndianDecimal(quote.changePct ?? 0, 2)}%)
            </Text>
          </View>

          <View style={s(t).detailChartCard}>
            <DetailChart t={t} points={(quote.series || []).map((v, i, a) => ({ date: '', session: '', value: v }))} accent={accent} label="30 days" />
          </View>

          <View style={s(t).sentimentCard}>
            <View style={s(t).sentimentHeader}>
              <Text style={s(t).sentimentTitle}>Market sentiment</Text>
              {newsLoading ? (
                <ActivityIndicator color={t.primary} size="small" />
              ) : news ? (
                <SentimentBadge t={t} sentiment={news.sentiment} />
              ) : null}
            </View>
            {news?.reasoning ? (
              <Text style={s(t).sentimentReasoning}>{news.reasoning}</Text>
            ) : newsError ? (
              <Text style={s(t).sentimentReasoning}>Couldn't load sentiment ({newsError})</Text>
            ) : !newsLoading ? (
              <Text style={s(t).sentimentReasoning}>Loading momentum…</Text>
            ) : null}
            {news?.trend ? (
              <View style={s(t).trendRow}>
                <TrendChip t={t} label="1D"  value={news.trend.d1} />
                <TrendChip t={t} label="7D"  value={news.trend.d7} />
                <TrendChip t={t} label="30D" value={news.trend.d30} />
              </View>
            ) : null}
            <Text style={s(t).sentimentNote}>
              *Signal derived from {displaySymbol} price momentum (source: Yahoo Finance). This is not investment, financial, tax or trading advice and is provided for informational purposes only. Equity prices are volatile and past performance does not guarantee future results. Please do your own research and consult a SEBI-registered (or locally licensed) advisor before making any investment decision.
            </Text>
          </View>

          <Text style={s(t).newsHeading}>📰  Latest news on {displaySymbol}</Text>
          {newsLoading ? (
            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
              <ActivityIndicator color={t.primary} />
            </View>
          ) : news?.articles?.length ? (
            news.articles.map((a, i) => (
              <Pressable
                key={i}
                onPress={() => { if (a.link) Linking.openURL(a.link).catch(() => {}); }}
                style={s(t).newsItem}
              >
                <Text style={s(t).newsTitle} numberOfLines={3}>{a.title}</Text>
                <Text style={s(t).newsMeta}>
                  {a.publisher || 'News'}{a.publishedAt ? ` · ${timeAgo(a.publishedAt)}` : ''}
                </Text>
              </Pressable>
            ))
          ) : (
            <Text style={s(t).newsEmpty}>No recent news found.</Text>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

export default function App() {
  const [data, setData] = useState(null);
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [, setTick] = useState(0);
  const [themeName, setThemeName] = useState('dark');
  const t = themes[themeName];

  // Tabs
  const [tab, setTab] = useState('bullion'); // 'bullion' | 'india' | 'usa'
  const isStockTab = tab === 'india' || tab === 'usa';
  const region = tab === 'usa' ? 'usa' : 'india';

  // Stocks watchlists (per region)
  const [watchlists, setWatchlists] = useState({ india: [], usa: [] });
  const [watchlistReady, setWatchlistReady] = useState(false);
  const [stockQuotes, setStockQuotes] = useState({ india: [], usa: [] });
  const [stocksLoading, setStocksLoading] = useState({ india: false, usa: false });
  const [stocksRefreshing, setStocksRefreshing] = useState({ india: false, usa: false });
  const [stockError, setStockError] = useState({ india: null, usa: null });

  const activeWatchlist = watchlists[region];
  const activeQuotes = stockQuotes[region];
  const activeLoading = stocksLoading[region];
  const activeRefreshing = stocksRefreshing[region];
  const activeError = stockError[region];

  // Add-stock search modal
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const searchDebounce = useRef(null);

  // Metal detail screen
  const [detailMetal, setDetailMetal] = useState(null); // { key, name, emoji, accent, perGram, perStandard, perStandardLabel }
  const [detailStock, setDetailStock] = useState(null); // quote object

  // Live USD->INR FX rate, auto-refreshed every 60s.
  const [usdInr, setUsdInr] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchUsdInr()
        .then((j) => { if (!cancelled && j?.rate) setUsdInr(j); })
        .catch(() => {});
    };
    load();
    const id = setInterval(load, 60000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  // Day-2 fix: if today's IBJA values are null (rates not yet published),
  // fall back to the most recent non-null snapshot from history.
  const effectiveCurrent = useMemo(() => {
    const live = data?.current || {};
    const points = history?.points || [];
    const keys = ['gold999', 'gold916', 'silver999', 'platinum999'];
    const values = {};
    const asOf = {};
    for (const k of keys) {
      if (live[k] != null) {
        values[k] = live[k];
        asOf[k] = null; // fresh — no caption needed
        continue;
      }
      for (let i = points.length - 1; i >= 0; i--) {
        const p = points[i];
        const v = p?.current?.[k];
        if (v != null) {
          values[k] = v;
          const dateStr = p?.date || (p?.key ? p.key.slice(0, 10) : null);
          const short = shortDate(dateStr);
          asOf[k] = short
            ? `as of ${short}${p?.session ? ' (' + p.session + ')' : ''}`
            : 'previous session';
          break;
        }
      }
    }
    return { values, asOf };
  }, [data, history]);

  const load = useCallback(async () => {
    try {
      setErrorMsg(null);
      const [d, h] = await Promise.all([
        fetchPricesLive(),
        fetchHistory().catch(() => null),
      ]);
      setData(d);
      setHistory(h);
      setStale(false);
    } catch (e) {
      setData(mockData());
      setStale(true);
      setErrorMsg(String(e?.message || e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 15000);
    return () => clearInterval(id);
  }, []);

  // Load watchlists from disk once
  useEffect(() => {
    (async () => {
      const [iList, uList] = await Promise.all([
        loadWatchlist('india'),
        loadWatchlist('usa'),
      ]);
      setWatchlists({ india: iList, usa: uList });
      setWatchlistReady(true);
    })();
  }, []);

  // Whenever a watchlist changes (and is ready), fetch quotes for that region
  const reloadQuotes = useCallback(async (r, symbols) => {
    if (!symbols || symbols.length === 0) {
      setStockQuotes((prev) => ({ ...prev, [r]: [] }));
      setStockError((prev) => ({ ...prev, [r]: null }));
      return;
    }
    setStocksLoading((prev) => ({ ...prev, [r]: true }));
    setStockError((prev) => ({ ...prev, [r]: null }));
    try {
      const res = await fetchStockQuotes(symbols);
      const byKey = {};
      (res.quotes || []).forEach((q) => { byKey[q.symbol] = q; });
      const ordered = symbols.map((s2) => byKey[s2] || { symbol: s2, error: 'no_data' });
      setStockQuotes((prev) => ({ ...prev, [r]: ordered }));
    } catch (e) {
      setStockError((prev) => ({ ...prev, [r]: String(e?.message || e) }));
    } finally {
      setStocksLoading((prev) => ({ ...prev, [r]: false }));
      setStocksRefreshing((prev) => ({ ...prev, [r]: false }));
    }
  }, []);

  useEffect(() => {
    if (!watchlistReady) return;
    reloadQuotes('india', watchlists.india);
  }, [watchlists.india, watchlistReady, reloadQuotes]);

  useEffect(() => {
    if (!watchlistReady) return;
    reloadQuotes('usa', watchlists.usa);
  }, [watchlists.usa, watchlistReady, reloadQuotes]);

  // Auto-refresh active region every 60s
  useEffect(() => {
    if (!isStockTab) return;
    if (activeWatchlist.length === 0) return;
    const id = setInterval(() => { reloadQuotes(region, activeWatchlist); }, 60000);
    return () => clearInterval(id);
  }, [tab, isStockTab, region, activeWatchlist, reloadQuotes]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  const onRefreshStocks = useCallback(() => {
    setStocksRefreshing((prev) => ({ ...prev, [region]: true }));
    reloadQuotes(region, activeWatchlist);
  }, [reloadQuotes, region, activeWatchlist]);

  const addStock = useCallback((symbol) => {
    if (!symbol) return;
    setWatchlists((prev) => {
      if (prev[region].includes(symbol)) return prev;
      const nextList = [...prev[region], symbol];
      saveWatchlist(region, nextList);
      return { ...prev, [region]: nextList };
    });
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
  }, [region]);

  const removeStock = useCallback((symbol) => {
    setWatchlists((prev) => {
      const nextList = prev[region].filter((s2) => s2 !== symbol);
      saveWatchlist(region, nextList);
      return { ...prev, [region]: nextList };
    });
  }, [region]);

  // Debounced search
  useEffect(() => {
    if (!searchOpen) return;
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchDebounce.current = setTimeout(async () => {
      try {
        const r = await searchStocks(q, region);
        setSearchResults(r.results || []);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => {
      if (searchDebounce.current) clearTimeout(searchDebounce.current);
    };
  }, [searchQuery, searchOpen, region]);

  const onShareApp = useCallback(async () => {
    try {
      await Share.share({
        message: `Try GoldSilver: Rate & Calculator — live IBJA gold & silver prices in INR. Install: ${SHARE_URL}`,
      });
    } catch {}
  }, []);

  return (
    <SafeAreaView style={[s(t).safe]}>
      <StatusBar
        barStyle={themeName === 'night' ? 'light-content' : 'dark-content'}
        backgroundColor={t.headerBg}
      />

      <View style={s(t).header}>
        <View style={s(t).headerTopRow}>
          <View style={{ flex: 1 }}>
            <Text style={s(t).headerTitle}>
              {tab === 'bullion' ? 'GoldSilver' : tab === 'usa' ? 'USA Stocks' : 'India Stocks'}
            </Text>
            <Text style={s(t).headerSubtitle}>
              {tab === 'bullion' ? (
                <>
                  {data?.date ? data.date : '—'}
                  {data?.session ? `  ·  ${data.session}` : ''}
                  {data?.fetchedAt
                    ? `  ·  Refreshed ${clockIST(data.fetchedAt)} IST`
                    : ''}
                </>
              ) : (
                <>
                  {activeWatchlist.length === 0
                    ? 'Tap + to add your first stock'
                    : `${activeWatchlist.length} stock${activeWatchlist.length === 1 ? '' : 's'} · auto-refresh every 60s`}
                </>
              )}
            </Text>
          </View>
          <PressableScale
            onPress={() => setThemeName(nextTheme(themeName))}
            style={s(t).iconBtn}
            hitSlop={8}
          >
            <Text style={s(t).iconBtnText}>
              {THEME_ICON[themeName]}
            </Text>
          </PressableScale>
          {tab === 'bullion' ? (
            <View style={s(t).fxChip}>
              <Text style={s(t).fxChipTop}>$1</Text>
              <Text style={s(t).fxChipBottom}>
                ₹{usdInr?.rate != null ? formatIndianDecimal(usdInr.rate, 2) : '—'}
              </Text>
            </View>
          ) : (
            <PressableScale onPress={() => setSearchOpen(true)} style={s(t).iconBtn} hitSlop={8}>
              <Text style={s(t).iconBtnText}>➕</Text>
            </PressableScale>
          )}
        </View>
      </View>

      {tab === 'bullion' && (
      <ScrollView
        contentContainerStyle={s(t).scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={t.primary}
            colors={[t.primary]}
          />
        }
      >
        {loading && !data ? (
          <View style={s(t).loadingBox}>
            <ActivityIndicator size="large" color={t.primary} />
            <Text style={s(t).loadingText}>Fetching IBJA rates…</Text>
          </View>
        ) : (
          <>
            {stale && (
              <View style={s(t).warnBox}>
                <Text style={s(t).warnTitle}>⚠ Showing fallback data</Text>
                <Text style={s(t).warnBody}>
                  Couldn't reach the live IBJA feed. Pull down to retry.
                </Text>
                {errorMsg ? <Text style={s(t).warnDetail}>{errorMsg}</Text> : null}
              </View>
            )}

            {(() => {
              const c = effectiveCurrent.values;
              const cards = [
                { name: 'Gold 24K (999)', emoji: '🥇', accent: '#D4A14A',
                  v: deriveGold(c.gold999), key: 'gold999', tappable: true },
                { name: 'Gold 22K (916)', emoji: '🪙', accent: '#C99A6B',
                  v: deriveGold(c.gold916), key: 'gold916', tappable: true },
                { name: 'Silver (999)', emoji: '🥈', accent: '#9AA5B1',
                  v: deriveSilver(c.silver999), key: 'silver999', tappable: true },
                { name: 'Platinum (999)', emoji: '🜂', accent: '#B0C4DE',
                  v: deriveGold(c.platinum999), key: 'platinum999', tappable: false },
              ];
              return cards
                .map((c) => {
                  const metalKey = c.key;
                  // Platinum often missing — render a placeholder card so user knows it exists.
                  if (!c.v) {
                    if (c.key !== 'platinum999') return null;
                    return (
                      <View key={c.name} style={s(t).platinumPending}>
                        <Text style={s(t).platinumPendingEmoji}>{c.emoji}</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={s(t).platinumPendingName}>{c.name}</Text>
                          <Text style={s(t).platinumPendingHint}>
                            Awaiting next IBJA weekday update
                          </Text>
                        </View>
                      </View>
                    );
                  }
                  const series =
                    history?.points?.map((p) => p.current?.[metalKey]).filter((x) => x != null) || [];
                  return (
                    <MetalCard
                      key={c.name}
                      t={t}
                      name={c.name}
                      emoji={c.emoji}
                      accent={c.accent}
                      perGram={c.v.perGram}
                      perStandard={c.v.perStandard}
                      perStandardLabel={c.v.label}
                      history={series}
                      asOfLabel={effectiveCurrent.asOf[metalKey]}
                      onPress={c.tappable ? () => setDetailMetal({
                        key: metalKey,
                        name: c.name,
                        emoji: c.emoji,
                        accent: c.accent,
                        perGram: c.v.perGram,
                        perStandard: c.v.perStandard,
                        perStandardLabel: c.v.label,
                      }) : null}
                    />
                  );
                });
            })()}

            <Calculator t={t} current={effectiveCurrent.values} />

            <Pressable onPress={onShareApp} style={s(t).shareAppBtn}>
              <Text style={s(t).shareAppBtnText}>📲  Share GoldSilver with friends</Text>
            </Pressable>

            <View style={s(t).footer}>
              <Text style={s(t).footerLine}>
                Last refresh: {clockIST(data.fetchedAt)} IST ({timeAgo(data.fetchedAt)})
              </Text>
              {data?.raw?.fetchedAt ? (
                <Text style={s(t).footerLine}>
                  IBJA fetched: {clockIST(data.raw.fetchedAt)} IST ({timeAgo(data.raw.fetchedAt)})
                </Text>
              ) : null}
              <Text style={s(t).footerLine}>
                Source: {data.source || 'IBJA'} · Pull down to refresh
              </Text>
              <Text style={s(t).footerNote}>
                *Rates per IBJA, exclusive of 3% GST & making charges
              </Text>
            </View>
          </>
        )}
      </ScrollView>
      )}

      {isStockTab && (
        <ScrollView
          contentContainerStyle={s(t).scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={activeRefreshing}
              onRefresh={onRefreshStocks}
              tintColor={t.primary}
              colors={[t.primary]}
            />
          }
        >
          {activeWatchlist.length === 0 ? (
            <View style={s(t).emptyBox}>
              <Text style={s(t).emptyEmoji}>📈</Text>
              <Text style={s(t).emptyTitle}>Your watchlist is empty</Text>
              <Text style={s(t).emptyBody}>
                {region === 'usa'
                  ? 'Add US stocks (NYSE / NASDAQ) to track live prices and 7-day trends.'
                  : 'Add Indian stocks (NSE / BSE) to track live prices and 7-day trends.'}
              </Text>
              <Pressable
                onPress={() => setSearchOpen(true)}
                style={s(t).addBtn}
              >
                <Text style={s(t).addBtnText}>➕  Add a stock</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {activeLoading && activeQuotes.length === 0 ? (
                <View style={s(t).loadingBox}>
                  <ActivityIndicator size="large" color={t.primary} />
                  <Text style={s(t).loadingText}>Loading your stocks…</Text>
                </View>
              ) : null}
              {activeError ? (
                <View style={s(t).warnBox}>
                  <Text style={s(t).warnTitle}>⚠ Couldn't refresh prices</Text>
                  <Text style={s(t).warnBody}>Pull down to retry.</Text>
                  <Text style={s(t).warnDetail}>{activeError}</Text>
                </View>
              ) : null}
              {activeQuotes.map((q) => (
                <StockCard
                  key={q.symbol}
                  t={t}
                  quote={q}
                  onRemove={removeStock}
                  onPress={() => setDetailStock(q)}
                />
              ))}
              <Pressable
                onPress={() => setSearchOpen(true)}
                style={s(t).addBtn}
              >
                <Text style={s(t).addBtnText}>➕  Add another stock</Text>
              </Pressable>
              <View style={s(t).footer}>
                <Text style={s(t).footerLine}>
                  Prices via Yahoo Finance · delayed up to ~15 min
                </Text>
                <Text style={s(t).footerNote}>
                  *For information only. Not investment advice.
                </Text>
              </View>
            </>
          )}
        </ScrollView>
      )}

      {/* Bottom tab bar */}
      <View style={s(t).tabBar}>
        {TABS.map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setTab(item.key);
              }}
              android_ripple={{ color: t.primary + '22', borderless: false }}
              style={({ pressed }) => [
                s(t).tabBtn,
                active && s(t).tabBtnActive,
                pressed && { opacity: 0.85 },
              ]}
            >
              <Text
                allowFontScaling={false}
                style={s(t).tabBtnIcon}
              >
                {item.icon}
              </Text>
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                style={[s(t).tabBtnText, active && s(t).tabBtnTextActive]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Search modal */}
      <Modal
        visible={searchOpen}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setSearchOpen(false)}
      >
        <SafeAreaView style={s(t).safe}>
          <View style={s(t).searchHeader}>
            <Text style={s(t).searchTitle}>Add a stock</Text>
            <Pressable onPress={() => setSearchOpen(false)} hitSlop={10}>
              <Text style={s(t).searchClose}>✕</Text>
            </Pressable>
          </View>
          <View style={s(t).searchInputWrap}>
            <TextInput
              autoFocus
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                region === 'usa'
                  ? 'Search e.g. AAPL, MSFT, TSLA…'
                  : 'Search e.g. RELIANCE, TCS, INFY…'
              }
              placeholderTextColor={t.fade}
              style={s(t).searchInput}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="search"
            />
          </View>
          {searching ? (
            <View style={{ padding: 20, alignItems: 'center' }}>
              <ActivityIndicator color={t.primary} />
            </View>
          ) : null}
          <FlatList
            data={searchResults}
            keyExtractor={(item) => item.symbol}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}
            ListEmptyComponent={
              !searching && searchQuery.trim().length >= 2 ? (
                <Text style={s(t).searchEmpty}>No matches. Try a ticker like RELIANCE or TCS.</Text>
              ) : !searching ? (
                <Text style={s(t).searchEmpty}>Type at least 2 characters…</Text>
              ) : null
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => addStock(item.symbol)}
                style={s(t).searchRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s(t).searchSymbol}>
                    {item.symbol.replace(/\.(NS|BO)$/, '')}
                    <Text style={s(t).searchExchange}>
                      {' '}· {item.symbol.endsWith('.NS') ? 'NSE' : item.symbol.endsWith('.BO') ? 'BSE' : (item.exchange || item.symbol.split('.')[1] || '')}
                    </Text>
                  </Text>
                  <Text style={s(t).searchName} numberOfLines={1}>{item.name}</Text>
                </View>
                <Text style={s(t).searchAdd}>Add</Text>
              </Pressable>
            )}
          />
        </SafeAreaView>
      </Modal>

      {/* Metal detail modal — 7d/30d trend, sentiment, news */}
      <MetalDetailModal
        t={t}
        themeName={themeName}
        metal={detailMetal}
        history7={history}
        onClose={() => setDetailMetal(null)}
      />

      {/* Stock detail modal — chart, sentiment, stock-specific news */}
      <StockDetailModal
        t={t}
        themeName={themeName}
        quote={detailStock}
        onClose={() => setDetailStock(null)}
      />
    </SafeAreaView>
  );
}

// Style factory keyed by theme — soft pastel / neumorphic
const s = (t) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: t.bg },
    header: {
      paddingHorizontal: 24,
      paddingTop: 24,
      paddingBottom: 20,
      backgroundColor: t.headerBg,
    },
    headerTopRow: { flexDirection: 'row', alignItems: 'center' },
    headerTitle: {
      color: t.title,
      fontSize: 26,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
    headerSubtitle: {
      color: t.sub,
      fontSize: 12,
      marginTop: 6,
      fontWeight: '500',
      letterSpacing: 0.3,
    },
    iconBtn: {
      marginLeft: 10,
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: t.button,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: t.shadowDark,
      shadowOffset: { width: 4, height: 4 },
      shadowOpacity: 0.35,
      shadowRadius: 8,
      elevation: 4,
    },
    iconBtnText: { fontSize: 18 },

    fxChip: {
      marginLeft: 10,
      minWidth: 64,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 14,
      backgroundColor: t.button,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: t.shadowDark,
      shadowOffset: { width: 4, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      elevation: 3,
    },
    fxChipTop: {
      color: t.muted,
      fontSize: 9,
      fontWeight: '700',
      letterSpacing: 0.5,
    },
    fxChipBottom: {
      color: t.text,
      fontSize: 14,
      fontWeight: '800',
      letterSpacing: 0.2,
      marginTop: 1,
    },

    scroll: { padding: 20, paddingBottom: 40 },

    card: {
      backgroundColor: t.card,
      borderRadius: 24,
      padding: 20,
      marginBottom: 18,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.35,
      shadowRadius: 14,
      elevation: 6,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
    emojiBubble: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    cardEmoji: { fontSize: 22 },
    cardTitle: {
      color: t.text,
      fontSize: 15,
      fontWeight: '700',
      letterSpacing: 0.2,
    },
    cardSubLabel: {
      color: t.muted,
      fontSize: 11,
      marginTop: 2,
      fontWeight: '500',
    },
    bigPrice: {
      color: t.text,
      fontSize: 34,
      fontWeight: '700',
      letterSpacing: 0.3,
      marginTop: 2,
    },
    asOfLabel: {
      color: t.muted,
      fontSize: 11,
      marginTop: 4,
      fontStyle: 'italic',
      letterSpacing: 0.2,
    },
    sparkWrap: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      marginTop: 12,
      paddingTop: 4,
    },
    sparkBars: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
      height: 36,
    },
    sparkBar: {
      flex: 1,
      marginRight: 2,
      borderRadius: 2,
    },
    sparkMeta: {
      marginLeft: 10,
      alignItems: 'flex-end',
    },
    sparkLabel: {
      color: t.muted,
      fontSize: 9,
      fontWeight: '700',
      letterSpacing: 1,
    },
    sparkChange: {
      fontSize: 13,
      fontWeight: '700',
      marginTop: 2,
    },
    sparkEmpty: {
      marginTop: 10,
      paddingVertical: 8,
    },
    sparkEmptyText: {
      color: t.fade,
      fontSize: 11,
      fontStyle: 'italic',
    },
    bigPriceSmall: { color: t.primary, fontSize: 22, fontWeight: '700', letterSpacing: 0.2 },
    divider: {
      height: 1,
      backgroundColor: t.cardDivider,
      marginVertical: 14,
      opacity: 0.7,
    },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    rowLabel: { color: t.sub, fontSize: 13, fontWeight: '500' },
    rowValue: { color: t.text, fontSize: 14, fontWeight: '700' },
    subNote: {
      color: t.muted,
      fontSize: 11,
      marginTop: 12,
      fontStyle: 'italic',
    },

    loadingBox: { padding: 40, alignItems: 'center' },
    loadingText: { color: t.sub, marginTop: 14, fontSize: 13, fontWeight: '500' },

    warnBox: {
      backgroundColor: t.warnBg,
      borderRadius: 18,
      padding: 16,
      marginBottom: 16,
    },
    warnTitle: { color: t.warnTitle, fontWeight: '700', fontSize: 13 },
    warnBody: { color: t.warnBody, marginTop: 4, fontSize: 12 },
    warnDetail: { color: t.warnBody, marginTop: 6, fontSize: 11, fontStyle: 'italic', opacity: 0.7 },

    // Calculator
    calcCard: {
      backgroundColor: t.card,
      borderRadius: 24,
      padding: 20,
      marginBottom: 18,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.35,
      shadowRadius: 14,
      elevation: 6,
    },
    calcTitle: {
      color: t.text,
      fontSize: 16,
      fontWeight: '700',
      marginBottom: 14,
      letterSpacing: 0.2,
    },
    calcInputRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
    calcInput: {
      flex: 1,
      backgroundColor: t.inputBg,
      borderRadius: 16,
      paddingHorizontal: 18,
      paddingVertical: 14,
      fontSize: 18,
      fontWeight: '600',
      color: t.text,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 2, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 6,
      elevation: 2,
    },
    calcUnit: { color: t.sub, fontSize: 13, marginLeft: 12, fontWeight: '500' },

    chipRow: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 16, marginHorizontal: -4 },
    chip: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 20,
      backgroundColor: t.button,
      margin: 4,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 2, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 5,
      elevation: 2,
    },
    chipText: {
      color: t.sub,
      fontSize: 12,
      fontWeight: '600',
    },

    calcResultBox: {
      backgroundColor: t.bg,
      borderRadius: 16,
      padding: 14,
    },

    segmentRow: {
      flexDirection: 'row',
      backgroundColor: t.bg,
      borderRadius: 14,
      padding: 4,
      marginBottom: 12,
    },
    segmentBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 10,
      alignItems: 'center',
    },
    segmentBtnActive: {
      backgroundColor: t.primary,
    },
    segmentText: {
      color: t.sub,
      fontSize: 13,
      fontWeight: '600',
    },
    segmentTextActive: {
      color: t.primaryText,
      fontWeight: '800',
    },

    makingRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 6,
    },
    makingInputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    makingInput: {
      color: t.text,
      fontSize: 14,
      fontWeight: '700',
      backgroundColor: t.card,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 4,
      minWidth: 46,
      textAlign: 'center',
      borderWidth: 1,
      borderColor: t.cardDivider,
    },
    makingPct: {
      color: t.sub,
      fontSize: 13,
      fontWeight: '700',
      marginLeft: 4,
    },
    makingValue: {
      color: t.text,
      fontSize: 14,
      fontWeight: '600',
      marginLeft: 10,
    },

    shareAppBtn: {
      backgroundColor: t.primary,
      borderRadius: 22,
      paddingVertical: 16,
      paddingHorizontal: 18,
      marginVertical: 12,
      alignItems: 'center',
      shadowColor: t.primary,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.35,
      shadowRadius: 12,
      elevation: 8,
    },
    shareAppBtnText: {
      color: t.primaryText,
      fontWeight: '700',
      fontSize: 14,
      letterSpacing: 0.5,
    },

    footer: { marginTop: 14, alignItems: 'center' },
    footerLine: { color: t.muted, fontSize: 11, marginTop: 4, fontWeight: '500' },
    footerNote: { color: t.text, fontSize: 11, marginTop: 10, fontWeight: '800', letterSpacing: 0.3 },

    // ----- Stocks -----
    stockCard: {
      backgroundColor: t.card,
      borderRadius: 22,
      padding: 18,
      marginBottom: 14,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.35,
      shadowRadius: 14,
      elevation: 6,
    },
    stockTopRow: { flexDirection: 'row', alignItems: 'flex-start' },
    stockSymbol: {
      color: t.text,
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
    stockExchange: {
      color: t.muted,
      fontSize: 11,
      fontWeight: '600',
    },
    stockName: {
      color: t.sub,
      fontSize: 12,
      marginTop: 2,
      fontWeight: '500',
    },
    stockRemoveBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: t.button,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stockRemoveText: { color: t.muted, fontSize: 14, fontWeight: '700' },
    stockMidRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      marginTop: 10,
    },
    stockPrice: {
      color: t.text,
      fontSize: 26,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
    stockChange: {
      fontSize: 13,
      fontWeight: '700',
      marginTop: 4,
    },
    stockSparkBars: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      height: 32,
      width: 90,
      marginLeft: 12,
    },
    stockSparkBar: {
      flex: 1,
      marginRight: 2,
      borderRadius: 2,
    },
    stockSparkPlaceholder: {
      width: 90,
      height: 32,
      marginLeft: 12,
    },
    stockError: {
      color: '#E15A5A',
      fontSize: 11,
      marginTop: 6,
      fontStyle: 'italic',
    },
    stockTapHint: {
      color: t.muted,
      fontSize: 11,
      marginTop: 8,
      textAlign: 'right',
      fontStyle: 'italic',
    },

    // Empty state
    emptyBox: {
      backgroundColor: t.card,
      borderRadius: 24,
      padding: 28,
      marginTop: 30,
      alignItems: 'center',
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.3,
      shadowRadius: 14,
      elevation: 5,
    },
    emptyEmoji: { fontSize: 44, marginBottom: 8 },
    emptyTitle: {
      color: t.text,
      fontSize: 18,
      fontWeight: '700',
      marginBottom: 6,
    },
    emptyBody: {
      color: t.sub,
      fontSize: 13,
      textAlign: 'center',
      marginBottom: 18,
      lineHeight: 19,
    },
    addBtn: {
      backgroundColor: t.primary,
      borderRadius: 22,
      paddingVertical: 14,
      paddingHorizontal: 22,
      alignItems: 'center',
      marginTop: 8,
      marginBottom: 8,
      shadowColor: t.primary,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.35,
      shadowRadius: 12,
      elevation: 8,
    },
    addBtnText: {
      color: t.primaryText,
      fontWeight: '700',
      fontSize: 14,
      letterSpacing: 0.5,
    },

    // Tab bar
    tabBar: {
      flexDirection: 'row',
      backgroundColor: t.headerBg,
      borderTopWidth: 1,
      borderTopColor: t.shadowDark + '22',
      paddingVertical: 6,
      paddingHorizontal: 8,
    },
    tabBtn: {
      flex: 1,
      minHeight: 56,
      paddingVertical: 8,
      paddingHorizontal: 4,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      marginHorizontal: 4,
      overflow: 'hidden',
    },
    tabBtnActive: {
      backgroundColor: t.primary + '22',
    },
    tabBtnIcon: {
      fontSize: 18,
      lineHeight: 22,
      marginBottom: 2,
      color: t.text,
      includeFontPadding: false,
      textAlign: 'center',
    },
    tabBtnText: {
      color: t.text,
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 0.3,
      includeFontPadding: false,
      textAlign: 'center',
      opacity: 0.7,
    },
    tabBtnTextActive: {
      color: t.primary,
      fontWeight: '800',
      opacity: 1,
    },

    // Search modal
    searchHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 8,
    },
    searchTitle: { color: t.text, fontSize: 20, fontWeight: '700' },
    searchClose: { color: t.muted, fontSize: 22, fontWeight: '600' },
    searchInputWrap: { paddingHorizontal: 20, paddingVertical: 12 },
    searchInput: {
      backgroundColor: t.inputBg,
      borderRadius: 16,
      paddingHorizontal: 18,
      paddingVertical: 14,
      fontSize: 16,
      fontWeight: '600',
      color: t.text,
    },
    searchEmpty: {
      color: t.fade,
      fontSize: 13,
      textAlign: 'center',
      marginTop: 30,
      fontStyle: 'italic',
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 14,
      backgroundColor: t.card,
      borderRadius: 14,
      marginBottom: 8,
    },
    searchSymbol: { color: t.text, fontSize: 15, fontWeight: '700' },
    searchExchange: { color: t.muted, fontSize: 11, fontWeight: '600' },
    searchName: { color: t.sub, fontSize: 12, marginTop: 2 },
    searchAdd: {
      color: t.primary,
      fontWeight: '700',
      fontSize: 13,
      marginLeft: 10,
    },

    // Card chevron + tap hint
    cardChevron: {
      fontSize: 30,
      fontWeight: '300',
      marginLeft: 8,
      marginRight: 2,
      marginTop: -4,
    },
    tapHint: {
      color: t.muted,
      fontSize: 11,
      marginTop: 12,
      fontStyle: 'italic',
      letterSpacing: 0.3,
    },

    // ---- Metal detail modal ----
    detailHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 4,
    },
    detailBackBtn: {
      paddingVertical: 8,
      paddingHorizontal: 6,
    },
    detailBackText: {
      color: t.primary,
      fontSize: 16,
      fontWeight: '600',
    },
    detailHero: {
      alignItems: 'center',
      paddingTop: 8,
      paddingBottom: 22,
    },
    detailTitle: {
      color: t.text,
      fontSize: 22,
      fontWeight: '700',
      marginTop: 10,
      letterSpacing: 0.2,
    },
    detailSub: {
      color: t.muted,
      fontSize: 12,
      fontWeight: '500',
      marginTop: 2,
    },
    detailPrice: {
      color: t.text,
      fontSize: 40,
      fontWeight: '800',
      marginTop: 14,
      letterSpacing: 0.4,
    },
    detailPerGram: {
      color: t.sub,
      fontSize: 13,
      marginTop: 4,
      fontWeight: '500',
    },
    rangeToggleRow: {
      flexDirection: 'row',
      gap: 10,
      marginBottom: 14,
      justifyContent: 'center',
    },
    rangeToggleBtn: {
      paddingVertical: 9,
      paddingHorizontal: 22,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: t.buttonBorder,
      backgroundColor: t.card,
    },
    rangeToggleText: {
      color: t.text,
      fontSize: 13,
      fontWeight: '600',
    },
    detailChartCard: {
      backgroundColor: t.card,
      borderRadius: 22,
      padding: 18,
      marginBottom: 16,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.25,
      shadowRadius: 14,
      elevation: 4,
    },
    hlCard: {
      backgroundColor: t.card,
      borderRadius: 22,
      padding: 16,
      marginBottom: 16,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.2,
      shadowRadius: 12,
      elevation: 3,
    },
    hlTitle: {
      color: t.text,
      fontSize: 14,
      fontWeight: '800',
      marginBottom: 10,
      letterSpacing: 0.2,
    },
    hlHeaderRow: {
      flexDirection: 'row',
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: t.buttonBorder,
    },
    hlRow: {
      flexDirection: 'row',
      paddingVertical: 9,
      borderBottomWidth: 1,
      borderBottomColor: t.buttonBorder + '55',
    },
    hlCell: {
      color: t.text,
      fontSize: 13,
    },
    hlHeader: {
      color: t.muted,
      fontSize: 11,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    hlFoot: {
      color: t.muted,
      fontSize: 10,
      fontStyle: 'italic',
      marginTop: 8,
      textAlign: 'right',
    },

    cityCard: {
      backgroundColor: t.card,
      borderRadius: 22,
      padding: 18,
      marginBottom: 18,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 4, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 10,
      elevation: 4,
    },
    cityTitle: {
      color: t.text,
      fontSize: 14,
      fontWeight: '700',
      marginBottom: 2,
      letterSpacing: 0.3,
    },
    citySubtitle: {
      color: t.muted,
      fontSize: 11,
      marginBottom: 10,
    },
    cityRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.border || t.muted + '33',
    },
    cityName: { color: t.text, fontSize: 13, fontWeight: '500' },
    cityValue: { color: t.text, fontSize: 13, fontWeight: '700' },
    cityFoot: {
      color: t.muted,
      fontSize: 10,
      fontStyle: 'italic',
      marginTop: 10,
      lineHeight: 14,
    },

    platinumPending: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: t.card,
      borderRadius: 24,
      padding: 18,
      marginBottom: 18,
      opacity: 0.7,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 4, height: 4 },
      shadowOpacity: 0.25,
      shadowRadius: 8,
      elevation: 2,
    },
    platinumPendingEmoji: {
      fontSize: 26,
      marginRight: 14,
      opacity: 0.8,
    },
    platinumPendingName: {
      color: t.text,
      fontSize: 15,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
    platinumPendingHint: {
      color: t.muted,
      fontSize: 11,
      marginTop: 2,
      fontStyle: 'italic',
    },
    detailChartBars: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      height: 120,
    },
    detailChartBarHit: {
      flex: 1,
      marginRight: 2,
      justifyContent: 'flex-end',
    },
    detailChartBar: {
      width: '100%',
      borderRadius: 3,
    },
    chartTooltip: {
      minHeight: 38,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 6,
    },
    chartTooltipValue: {
      color: t.text,
      fontSize: 18,
      fontWeight: '800',
      letterSpacing: 0.2,
    },
    chartTooltipMeta: {
      color: t.muted,
      fontSize: 11,
      marginTop: 2,
      letterSpacing: 0.4,
    },
    chartTooltipHint: {
      color: t.muted,
      fontSize: 11,
      fontStyle: 'italic',
    },
    chartXAxis: {
      flexDirection: 'row',
      marginTop: 6,
    },
    chartXAxisLabel: {
      flex: 1,
      marginRight: 2,
      color: t.muted,
      fontSize: 9,
      textAlign: 'center',
      letterSpacing: 0.3,
    },
    detailChartLegend: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 12,
    },
    detailChartLegendLow: { color: t.muted, fontSize: 11, fontWeight: '600' },
    detailChartLegendHigh: { color: t.muted, fontSize: 11, fontWeight: '600' },
    detailChartLegendChange: { fontSize: 13, fontWeight: '700' },
    detailChartEmpty: { paddingVertical: 40, alignItems: 'center' },
    detailChartEmptyText: {
      color: t.fade,
      fontSize: 12,
      fontStyle: 'italic',
      textAlign: 'center',
      paddingHorizontal: 20,
    },

    sentimentCard: {
      backgroundColor: t.card,
      borderRadius: 22,
      padding: 18,
      marginBottom: 18,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.25,
      shadowRadius: 14,
      elevation: 4,
    },
    sentimentHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    sentimentTitle: {
      color: t.text,
      fontSize: 15,
      fontWeight: '700',
      letterSpacing: 0.2,
    },
    sentimentBadge: {
      paddingVertical: 6,
      paddingHorizontal: 14,
      borderRadius: 14,
    },
    sentimentBadgeText: {
      color: '#fff',
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1.2,
    },
    sentimentReasoning: {
      color: t.sub,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 12,
      fontWeight: '500',
    },
    trendRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 14,
    },
    trendChip: {
      flex: 1,
      backgroundColor: t.bg,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: 'center',
    },
    trendChipLabel: {
      color: t.muted,
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 1,
    },
    trendChipValue: {
      color: t.text,
      fontSize: 14,
      fontWeight: '700',
      marginTop: 4,
    },
    sentimentNote: {
      color: t.text,
      fontSize: 11,
      marginTop: 12,
      fontWeight: '800',
      letterSpacing: 0.3,
    },

    newsHeading: {
      color: t.text,
      fontSize: 16,
      fontWeight: '700',
      marginTop: 4,
      marginBottom: 12,
      letterSpacing: 0.2,
    },
    newsItem: {
      backgroundColor: t.card,
      borderRadius: 16,
      padding: 14,
      marginBottom: 10,
    },
    newsTitle: {
      color: t.text,
      fontSize: 14,
      fontWeight: '600',
      lineHeight: 19,
    },
    newsMeta: {
      color: t.muted,
      fontSize: 11,
      marginTop: 6,
      fontWeight: '500',
    },
    newsEmpty: {
      color: t.fade,
      fontSize: 13,
      fontStyle: 'italic',
      textAlign: 'center',
      paddingVertical: 20,
    },

    // Detail tabs
    detailTabBar: {
      flexDirection: 'row',
      gap: 6,
      marginBottom: 16,
    },
    detailTabBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: t.buttonBorder,
      backgroundColor: t.card,
      alignItems: 'center',
    },
    detailTabText: {
      color: t.sub,
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.3,
    },

    // City-wise rates
    cityIntroCard: {
      backgroundColor: t.card,
      borderRadius: 18,
      padding: 14,
      marginBottom: 14,
    },
    cityIntroTitle: {
      color: t.text,
      fontSize: 14,
      fontWeight: '700',
      marginBottom: 6,
      letterSpacing: 0.2,
    },
    cityIntroBody: {
      color: t.sub,
      fontSize: 12,
      lineHeight: 17,
      fontWeight: '500',
    },
    citySpreadCard: {
      backgroundColor: t.card,
      borderRadius: 20,
      paddingVertical: 16,
      paddingHorizontal: 14,
      marginBottom: 14,
      shadowColor: t.shadowDark,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 0.2,
      shadowRadius: 12,
      elevation: 3,
    },
    citySpreadRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    citySpreadLabel: {
      color: t.muted,
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 0.8,
    },
    citySpreadCity: {
      fontSize: 15,
      fontWeight: '800',
      marginTop: 4,
    },
    citySpreadPrice: {
      color: t.text,
      fontSize: 13,
      fontWeight: '700',
      marginTop: 2,
    },
    citySpreadMiddle: {
      paddingHorizontal: 10,
      alignItems: 'center',
    },
    citySpreadSpread: {
      color: t.fade,
      fontSize: 9,
      fontWeight: '700',
      letterSpacing: 1,
    },
    citySpreadAmount: {
      color: t.text,
      fontSize: 14,
      fontWeight: '800',
      marginTop: 2,
    },
    citySpreadUnit: {
      color: t.muted,
      fontSize: 10,
      fontWeight: '600',
    },
    bubbleGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      marginBottom: 4,
    },
    bubble: {
      borderRadius: 22,
      borderWidth: 1.5,
      paddingVertical: 14,
      paddingHorizontal: 10,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 86,
    },
    bubbleStar: {
      position: 'absolute',
      top: 5,
      right: 7,
      fontSize: 12,
    },
    bubbleCity: {
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 0.3,
      marginBottom: 4,
    },
    bubblePrice: {
      color: t.text,
      fontSize: 12,
      fontWeight: '800',
    },
    bubbleDelta: {
      color: t.muted,
      fontSize: 9,
      marginTop: 3,
      fontWeight: '600',
      letterSpacing: 0.3,
    },
    cityFooter: {
      color: t.fade,
      fontSize: 11,
      marginTop: 12,
      fontStyle: 'italic',
      textAlign: 'center',
    },
  });
