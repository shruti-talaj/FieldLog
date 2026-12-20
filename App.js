import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, FlatList, KeyboardAvoidingView, Platform,
  Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import NetInfo from '@react-native-community/netinfo';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { EMPTY_DRAFT, OUTCOMES, dayKey, todayVisits, startRetryLoop } from './src/visits';
import { store, sync, setOnline, isForeground } from './src/runtime';

const C = {
  background: '#F4F7F5', white: '#FFFFFF', ink: '#162E29', muted: '#61746D',
  dark: '#183C35', teal: '#087D64', green: '#147A61', mint: '#DDF2E8',
  line: '#DDE6E1', amber: '#98651F', amberBg: '#FFF1D9', red: '#A83A3A',
  redBg: '#FDEDED', lightText: '#B9D7CD'
};
const OUTCOME_INFO = {
  'Successful': { icon: 'checkmark-circle-outline', color: C.green, bg: C.mint },
  'Follow-up needed': { icon: 'calendar-outline', color: '#8C5A15', bg: '#FFF1D9' },
  'Shop closed': { icon: 'lock-closed-outline', color: '#566B75', bg: '#EDF2F5' },
  'Not interested': { icon: 'close-circle-outline', color: '#A83A3A', bg: '#FDEDED' }
};
const FILTERS = ['All', 'Pending', 'Synced'];
const timeLabel = date => new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dateLabel = date => new Date(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const hasDraftContent = value => Boolean(value.shopName || value.outcome || value.note);

function Icon({ name, size = 20, color = C.ink }) {
  return <Ionicons name={name} size={size} color={color} />;
}
function PrimaryButton({ title, icon, onPress, disabled = false, loading = false }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy: loading }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.primary, (pressed || disabled) && s.dim]}>
    {loading ? <ActivityIndicator color={C.white} /> : <Icon name={icon} color={C.white} size={22} />}
    <Text style={s.primaryText}>{title}</Text>
  </Pressable>;
}
function ConnectionPill({ online }) {
  const connected = online === true;
  return <View style={[s.connection, !connected && s.connectionOffline]}>
    <Icon name={connected ? 'wifi-outline' : 'cloud-offline-outline'} size={16} color={connected ? C.green : C.amber} />
    <Text style={[s.connectionText, !connected && { color: C.amber }]}>
      {online === null ? 'Checking' : connected ? 'Online' : 'Offline'}
    </Text>
  </View>;
}
function BrandHeader({ online }) {
  return <View style={s.topbar}>
    <View style={s.brand}>
      <View style={s.brandIcon}><Icon name="location" size={24} color={C.white} /></View>
      <Text style={s.brandName}>FieldLog<Text style={{ color: C.teal }}>.</Text></Text>
    </View>
    <ConnectionPill online={online} />
  </View>;
}
function SummaryCard({ today, synced, pending }) {
  const percent = today ? Math.round(synced / today * 100) : 0;
  return <View style={s.summary}>
    <View style={s.summaryTop}>
      <View>
        <Text style={s.summaryLabel}>Visits logged</Text>
        <Text style={s.summaryCount}>{today}</Text>
      </View>
      <View style={s.summaryIcon}><Icon name="location-outline" color="#D8F3E9" size={28} /></View>
    </View>
    <View style={s.progressTrack} accessibilityLabel={percent + '% of today’s visits synced'}>
      <View style={[s.progressFill, { width: percent + '%' }]} />
    </View>
    <View style={s.summaryBottom}>
      <View style={s.summaryMetric}><View style={s.syncedDot} /><Text style={s.summaryMetricText}>{synced} synced</Text></View>
      <View style={s.summaryMetric}><View style={s.pendingDot} /><Text style={s.summaryMetricText}>{pending} pending</Text></View>
      <Text style={s.summaryPercent}>{percent}%</Text>
    </View>
  </View>;
}
function SyncPanel({ visits, online, busy, onRetry }) {
  const pending = visits.filter(v => !v.syncedAt).length;
  const last = visits.filter(v => v.syncedAt).reduce((latest, v) => v.syncedAt > latest ? v.syncedAt : latest, '');
  const title = busy ? 'Syncing saved visits' : pending ? (pending === 1 ? '1 visit in sync queue' : pending + ' visits in sync queue') : 'All visits up to date';
  const sub = pending ? (online ? 'Saved on device · retrying automatically' : 'Saved on device · sync resumes online') :
    last ? 'Last delivered ' + (dayKey(last) === dayKey() ? timeLabel(last) : new Date(last).toLocaleDateString()) :
      'New visits are saved locally first.';
  return <View style={s.syncPanel}>
    <View style={[s.syncIcon, pending > 0 && { backgroundColor: C.amberBg }]}>
      {busy ? <ActivityIndicator color={C.teal} /> :
        <Icon name={pending ? 'cloud-upload-outline' : 'shield-checkmark-outline'} color={pending ? C.amber : C.teal} size={23} />}
    </View>
    <View style={s.flex}>
      <Text style={s.syncTitle}>{title}</Text>
      <Text style={s.syncCopy}>{sub}</Text>
    </View>
    {pending > 0 && <Pressable accessibilityRole="button" accessibilityState={{ disabled: !online || busy }}
      disabled={!online || busy} onPress={onRetry} style={[s.retryAction, (!online || busy) && s.dim]}>
      <Icon name="refresh-outline" color={C.teal} size={19} /><Text style={s.retryText}>Retry</Text>
    </Pressable>}
  </View>;
}
function DraftCard({ draft, onResume }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Resume unfinished visit" onPress={onResume} style={s.draftCard}>
    <View style={s.draftIcon}><Icon name="document-text-outline" color={C.teal} size={22} /></View>
    <View style={s.flex}>
      <Text style={s.draftLabel}>Unfinished visit · saved on device</Text>
      <Text numberOfLines={1} style={s.draftName}>{draft.shopName.trim() || 'Untitled shop visit'}</Text>
      <Text style={s.syncCopy}>Last edited {dayKey(draft.updatedAt) === dayKey() ? timeLabel(draft.updatedAt) : new Date(draft.updatedAt).toLocaleDateString()}</Text>
    </View>
    <Icon name="chevron-forward" size={21} color={C.teal} />
  </Pressable>;
}
function VisitCard({ visit }) {
  const status = !!visit.syncedAt;
  const info = OUTCOME_INFO[visit.outcome];
  const pendingText = visit.lastError ? 'Retry pending' : 'Pending';
  return <View style={s.visitCard}>
    <View style={s.visitTop}>
      <View style={s.shopIcon}><Icon name="storefront-outline" color={C.teal} size={23} /></View>
      <View style={s.flex}>
        <Text style={s.shopName}>{visit.shopName}</Text>
        <Text style={s.visitTime}>{timeLabel(visit.createdAt)}</Text>
      </View>
      <View style={[s.statusBadge, status ? s.statusSynced : s.statusPending]}>
        <Icon name={status ? 'checkmark-circle' : 'time-outline'} color={status ? C.green : C.amber} size={14} />
        <Text style={[s.badgeText, { color: status ? C.green : C.amber }]}>{status ? 'Synced' : pendingText}</Text>
      </View>
    </View>
    <View style={[s.outcomeChip, { backgroundColor: info.bg }]}>
      <Icon name={info.icon} color={info.color} size={15} />
      <Text style={[s.outcomeText, { color: info.color }]}>{visit.outcome}</Text>
    </View>
    {Boolean(visit.note) && <Text style={s.note}>{visit.note}</Text>}
    <View style={s.cardDivider} />
    <View style={s.delivery}>
      <Icon name="checkmark-done-outline" size={16} color={C.teal} />
      <Text style={s.deliveryText}>Saved {timeLabel(visit.createdAt)}</Text>
      <View style={s.deliveryLine} />
      <Icon name={status ? 'cloud-done-outline' : 'cloud-upload-outline'} size={16} color={status ? C.teal : C.amber} />
      <Text style={[s.deliveryText, !status && { color: C.amber }]}>
        {status ? 'Synced ' + timeLabel(visit.syncedAt) : visit.lastError ? 'Retrying' : 'Queued'}
      </Text>
    </View>
  </View>;
}
function Dashboard({ visits, draft, online, busy, onAdd, onRetry }) {
  const [filter, setFilter] = useState('All');
  const todays = todayVisits(visits);
  const synced = todays.filter(v => v.syncedAt).length;
  const visible = todays.filter(v => filter === 'All' || (filter === 'Synced' ? !!v.syncedAt : !v.syncedAt));
  const header = <View>
    <View style={s.heading}>
      <Text style={s.dateText}>{dateLabel(Date.now())}</Text>
      <Text style={s.title}>Today's visits</Text>
    </View>
    <SummaryCard today={todays.length} synced={synced} pending={todays.length - synced} />
    <SyncPanel visits={visits} online={online} busy={busy} onRetry={onRetry} />
    {draft && <DraftCard draft={draft} onResume={onAdd} />}
    <View style={s.sectionHeading}><Text style={s.sectionTitle}>Visit log</Text><Text style={s.sectionCount}>{visible.length} {visible.length === 1 ? 'visit' : 'visits'}</Text></View>
    <View style={s.filters}>
      {FILTERS.map(value => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: filter === value }}
        onPress={() => setFilter(value)} style={[s.filter, filter === value && s.filterActive]}>
        <Text style={[s.filterText, filter === value && s.filterTextActive]}>{value}</Text>
      </Pressable>)}
    </View>
  </View>;
  return <View style={s.flex}>
    <BrandHeader online={online} />
    <FlatList data={visible} keyExtractor={v => v.id} renderItem={({ item }) => <VisitCard visit={item} />}
      style={s.flex} showsVerticalScrollIndicator={false} contentContainerStyle={s.list}
      ListHeaderComponent={header} ListEmptyComponent={<View style={s.empty}>
        <View style={s.emptyIcon}><Icon name={filter === 'All' ? 'storefront-outline' : 'checkmark-done-outline'} size={30} color={C.teal} /></View>
        <Text style={s.emptyTitle}>{filter === 'All' ? 'Ready for your first visit' : 'No ' + filter.toLowerCase() + ' visits'}</Text>
        <Text style={s.emptyCopy}>{filter === 'All' ? 'Add a shop visit to start your day. It will be saved even without internet.' : 'Choose another filter to view your visits.'}</Text>
      </View>} />
    <View style={s.footer}>
      <PrimaryButton title={draft ? 'Continue visit' : 'Log a visit'} icon={draft ? 'create-outline' : 'add'} onPress={onAdd} />
      <View style={s.footerHint}><Icon name="phone-portrait-outline" size={13} color={C.muted} /><Text style={s.footerText}>Offline-ready · saved on this device</Text></View>
    </View>
  </View>;
}
function VisitForm({ draft, online, onBack, onSave }) {
  const [resuming] = useState(Boolean(draft));
  const initial = draft ? { shopName: draft.shopName, outcome: draft.outcome, note: draft.note } : { ...EMPTY_DRAFT };
  const [form, setForm] = useState(initial);
  const formRef = useRef(initial);
  const [draftStatus, setDraftStatus] = useState(draft ? 'saved' : 'empty');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const locked = useRef(false);
  const revision = useRef(0);
  const persist = value => {
    const current = ++revision.current;
    setDraftStatus('saving');
    return store.saveDraft(value).then(() => {
      if (current === revision.current) setDraftStatus(hasDraftContent(value) ? 'saved' : 'empty');
    }, err => {
      if (current === revision.current) setDraftStatus('error');
      throw err;
    });
  };
  const change = (key, value) => {
    if (locked.current) return;
    const next = { ...formRef.current, [key]: value };
    formRef.current = next; setForm(next); setError(''); setConfirmDiscard(false);
    // Queue each edit immediately. Status is only "saved" when the latest write completes.
    persist(next).catch(() => {});
  };
  const execute = async (action, failure) => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try { await action(); }
    catch { setError(failure); }
    finally { locked.current = false; setBusy(false); }
  };
  const leave = () => execute(async () => {
    await persist(formRef.current);
    onBack();
  }, 'Your draft could not be saved. Try again or discard the draft.');
  const submit = () => {
    const value = formRef.current;
    if (!value.shopName.trim() || !value.outcome) {
      setError('Enter a shop name and select an outcome.');
      return;
    }
    execute(() => onSave(value), 'Could not save your visit. Your form is still here; please retry.');
  };
  const discard = () => execute(async () => {
    await store.clearDraft();
    onBack();
  }, 'Could not discard the draft. Please try again.');
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { leaveRef.current(); return true; });
    return () => sub.remove();
  }, []);
  const statusText = { saved: 'Draft saved', saving: 'Saving draft…', error: 'Draft not saved', empty: 'Autosave on' }[draftStatus];
  const statusColor = draftStatus === 'error' ? C.red : C.teal;
  return <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={s.formTopbar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to today's visits" onPress={leave} disabled={busy} style={s.backButton}>
        <Icon name="arrow-back" size={22} />
      </Pressable>
      <Text style={s.navTitle}>Log visit</Text>
      <View style={[s.draftStatus, draftStatus === 'error' && { backgroundColor: C.redBg }]} accessibilityLiveRegion="polite">
        <Icon name={draftStatus === 'saving' ? 'time-outline' : draftStatus === 'error' ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={16} color={statusColor} />
        <Text style={[s.draftStatusText, { color: statusColor }]}>{statusText}</Text>
      </View>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={s.formContent}>
      <View style={s.formHeading}>
        <Text style={s.title}>{resuming ? 'Continue your visit' : 'New shop visit'}</Text>
        <Text style={s.subtitle}>Your progress is saved as you type.</Text>
      </View>
      <View style={[s.formNotice, online !== true && { backgroundColor: C.amberBg }]}>
        <Icon name={online ? 'shield-checkmark-outline' : 'cloud-offline-outline'} size={22} color={online ? C.teal : C.amber} />
        <Text style={s.noticeText}>{online ? 'Saved locally first, then synced automatically.' : 'You’re offline. Keep logging visits as usual.'}</Text>
      </View>
      <View style={s.formCard}>
        <Text style={s.fieldLabel}>Shop name <Text style={s.required}>*</Text></Text>
        <View style={s.inputWrap}><Icon name="storefront-outline" color={C.muted} size={20} />
          <TextInput accessibilityLabel="Shop name" style={s.input} placeholder="e.g. Sharma General Store"
            placeholderTextColor="#87958E" maxLength={100} editable={!busy} value={form.shopName} onChangeText={v => change('shopName', v)} />
        </View>
        <Text style={s.fieldLabel}>Visit outcome <Text style={s.required}>*</Text></Text>
        <View style={s.options}>
          {OUTCOMES.map(option => {
            const item = OUTCOME_INFO[option], selected = form.outcome === option;
            return <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: busy }}
              disabled={busy} onPress={() => change('outcome', option)} style={[s.option, selected && s.optionSelected]}>
              <View style={[s.optionIcon, { backgroundColor: selected ? C.mint : item.bg }]}>
                <Icon name={item.icon} color={selected ? C.teal : item.color} size={22} />
              </View>
              <Text style={[s.optionText, selected && { color: C.teal }]}>{option}</Text>
              <View style={[s.radio, selected && s.radioSelected]}>{selected && <View style={s.radioDot} />}</View>
            </Pressable>;
          })}
        </View>
        <View style={s.labelRow}><Text style={s.fieldLabel}>Visit notes <Text style={s.optional}>(optional)</Text></Text><Text style={s.counter}>{form.note.length}/500</Text></View>
        <TextInput accessibilityLabel="Visit notes" style={s.textarea} placeholder="Add any details or follow-up notes…"
          placeholderTextColor="#87958E" multiline maxLength={500} editable={!busy} value={form.note} onChangeText={v => change('note', v)} />
      </View>
      {draftStatus === 'error' && <View style={s.inlineError}><Icon name="alert-circle-outline" color={C.red} /><Text style={s.errorText}>The latest draft change could not be saved. Keep the form open and retry with Save visit or Back.</Text></View>}
      {!!error && <View style={s.inlineError} accessibilityLiveRegion="polite"><Icon name="alert-circle-outline" color={C.red} /><Text style={s.errorText}>{error}</Text></View>}
      {hasDraftContent(form) && <View style={s.discardArea}>
        {!confirmDiscard ? <Pressable accessibilityRole="button" onPress={() => setConfirmDiscard(true)} disabled={busy} style={s.discardButton}><Icon name="trash-outline" size={17} color={C.muted} /><Text style={s.discardText}>Discard draft</Text></Pressable> :
          <View style={s.confirmBox}>
            <Text style={s.confirmText}>Discard this unfinished visit?</Text>
            <View style={s.confirmActions}>
              <Pressable accessibilityRole="button" onPress={() => setConfirmDiscard(false)} style={s.smallAction}><Text style={s.keepText}>Keep draft</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={discard} disabled={busy} style={s.smallAction}><Text style={s.deleteText}>Discard</Text></Pressable>
            </View>
          </View>}
      </View>}
    </ScrollView>
    <View style={s.footer}>
      <PrimaryButton title={busy ? 'Please wait…' : 'Save visit'} icon="checkmark" onPress={submit} disabled={busy} loading={busy} />
      <View style={s.footerHint}><Icon name="shield-checkmark-outline" size={14} color={C.muted} /><Text style={s.footerText}>No connection required to save</Text></View>
    </View>
  </KeyboardAvoidingView>;
}

function Main() {
  const [visits, setVisits] = useState([]);
  const [draft, setDraft] = useState(null);
  const [online, setConnection] = useState(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [screen, setScreen] = useState('list');
  const [, setDay] = useState(dayKey);
  const back = useCallback(() => setScreen('list'), []);
  const syncRunning = useRef(false);
  const runSync = useCallback(async (force = false) => {
    if (syncRunning.current || !isForeground()) return;
    if (!store.list().some(v => !v.syncedAt && (force || v.nextRetryAt <= Date.now()))) return;
    syncRunning.current = true; setBusy(true);
    try { await sync.run({ force }); setError(''); }
    catch { setError('Could not update sync status. Saved visits will be retried.'); }
    finally { syncRunning.current = false; setBusy(false); }
  }, []);
  const load = useCallback(async () => {
    setError('');
    try {
      const data = await store.load(); setVisits(data); setDraft(store.getDraft()); setReady(true);
    } catch { setError('Could not read saved visits. Your device data has not been overwritten.'); }
  }, []);
  useEffect(() => {
    const unsubscribe = store.subscribe((records, pendingDraft) => { setVisits(records); setDraft(pendingDraft); });
    load();
    return unsubscribe;
  }, [load]);
  useEffect(() => {
    // The browser preview has no native radio state. The browser's explicit
    // online/offline events also work in mobile browsers and DevTools.
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const updateBrowser = () => {
        const connected = window.navigator.onLine;
        setOnline(connected); setConnection(connected);
      };
      updateBrowser();
      window.addEventListener('online', updateBrowser);
      window.addEventListener('offline', updateBrowser);
      return () => {
        window.removeEventListener('online', updateBrowser);
        window.removeEventListener('offline', updateBrowser);
      };
    }
    const updateNetwork = state => {
      const connected = state.isConnected === null ? null :
        state.isConnected === true && state.isInternetReachable !== false;
      setOnline(connected === true); setConnection(connected);
    };
    const unsubscribe = NetInfo.addEventListener(updateNetwork);
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') { setDay(dayKey()); NetInfo.refresh().catch(() => {}); }
    });
    return () => { unsubscribe(); app.remove(); };
  }, []);
  useEffect(() => {
    if (!ready) return;
    return startRetryLoop({ isActive: isForeground, isOnline: () => online === true, runSync, onTick: () => setDay(dayKey()) });
  }, [ready, online, runSync]);
  const save = async input => {
    await store.add(input);
    back();
    if (online) runSync();
  };
  return <SafeAreaView style={s.outer}>
    <StatusBar barStyle="dark-content" />
    <View style={s.shell}>
      {!ready ? <View style={s.loading}>
        {error ? <><Text style={s.errorText}>{error}</Text><PrimaryButton title="Retry loading" icon="refresh-outline" onPress={load} /></> :
          <><View style={s.brandIcon}><Icon name="location" size={24} color={C.white} /></View><ActivityIndicator color={C.teal} style={{ marginTop: 20 }} /></>}
      </View> : <>
        {!!error && <View style={[s.inlineError, { marginHorizontal: 20, marginTop: 12 }]}><Icon name="alert-circle-outline" color={C.red} /><Text style={s.errorText}>{error}</Text></View>}
        {screen === 'list' ? <Dashboard visits={visits} draft={draft} online={online} busy={busy} onAdd={() => setScreen('form')} onRetry={() => runSync(true)} /> :
          <VisitForm draft={draft} online={online} onBack={back} onSave={save} />}
      </>}
    </View>
  </SafeAreaView>;
}
export default function App() {
  return <SafeAreaProvider><Main /></SafeAreaProvider>;
}

const s = StyleSheet.create({
  outer: { flex: 1, backgroundColor: '#E9EFEB', alignItems: 'center' },
  shell: { flex: 1, width: '100%', maxWidth: 540, backgroundColor: C.background },
  flex: { flex: 1 },
  dim: { opacity: 0.5 },
  topbar: { height: 76, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, backgroundColor: C.background },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: C.teal, alignItems: 'center', justifyContent: 'center' },
  brandName: { fontSize: 24, color: C.ink, fontWeight: '800', letterSpacing: -1 },
  connection: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.mint, paddingVertical: 8, paddingHorizontal: 11, borderRadius: 22 },
  connectionOffline: { backgroundColor: C.amberBg },
  connectionText: { color: C.green, fontSize: 12, fontWeight: '700' },
  list: { paddingHorizontal: 20, paddingBottom: 16, flexGrow: 1 },
  heading: { marginTop: 6, marginBottom: 17 },
  title: { fontSize: 31, color: C.ink, fontWeight: '800', letterSpacing: -1.05, lineHeight: 38 },
  dateText: { color: C.muted, fontSize: 13, fontWeight: '600', marginBottom: 4 },
  summary: { borderRadius: 24, backgroundColor: C.dark, padding: 20, marginBottom: 12 },
  summaryTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  summaryLabel: { color: C.lightText, fontSize: 14, fontWeight: '600' },
  summaryCount: { color: C.white, fontSize: 47, fontWeight: '800', lineHeight: 56, letterSpacing: -2 },
  summaryIcon: { width: 52, height: 52, borderRadius: 17, backgroundColor: '#2E554B', alignItems: 'center', justifyContent: 'center' },
  progressTrack: { height: 7, borderRadius: 10, backgroundColor: '#4D6B63', overflow: 'hidden', marginTop: 13 },
  progressFill: { height: '100%', backgroundColor: '#9CE4BF', borderRadius: 10 },
  summaryBottom: { flexDirection: 'row', alignItems: 'center', gap: 15, marginTop: 11, flexWrap: 'wrap' },
  summaryMetric: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  syncedDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#9CE4BF' },
  pendingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#F5CB81' },
  summaryMetricText: { color: '#E3F0EC', fontSize: 12, fontWeight: '600' },
  summaryPercent: { color: C.lightText, fontSize: 12, fontWeight: '700', marginLeft: 'auto' },
  syncPanel: { flexDirection: 'row', alignItems: 'center', gap: 11, backgroundColor: C.white, borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 13, marginBottom: 12 },
  syncIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: C.mint, alignItems: 'center', justifyContent: 'center' },
  syncTitle: { color: C.ink, fontSize: 14, fontWeight: '700', lineHeight: 19 },
  syncCopy: { fontSize: 12, color: C.muted, lineHeight: 17, marginTop: 3 },
  retryAction: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 1 },
  retryText: { color: C.teal, fontWeight: '700', fontSize: 11 },
  draftCard: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 13, borderRadius: 18, backgroundColor: '#E9F4EE', borderColor: '#C8E3D4', borderWidth: 1, marginBottom: 10 },
  draftIcon: { width: 40, height: 45, borderRadius: 12, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center' },
  draftLabel: { color: C.teal, fontSize: 11, fontWeight: '700' },
  draftName: { color: C.ink, fontSize: 15, fontWeight: '700', marginTop: 3 },
  sectionHeading: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 12, marginBottom: 10 },
  sectionTitle: { fontSize: 20, color: C.ink, fontWeight: '800', letterSpacing: -0.4 },
  sectionCount: { fontSize: 12, color: C.muted, fontWeight: '600' },
  filters: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  filter: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 41, borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.white, paddingVertical: 8 },
  filterActive: { backgroundColor: C.dark, borderColor: C.dark },
  filterText: { color: C.muted, fontSize: 13, fontWeight: '700' },
  filterTextActive: { color: C.white },
  visitCard: { padding: 15, borderRadius: 18, backgroundColor: C.white, borderColor: C.line, borderWidth: 1, marginBottom: 10 },
  visitTop: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  shopIcon: { width: 43, height: 43, borderRadius: 13, backgroundColor: '#EDF5F1', alignItems: 'center', justifyContent: 'center' },
  shopName: { fontSize: 15, color: C.ink, fontWeight: '800', lineHeight: 21 },
  visitTime: { fontSize: 12, color: C.muted, marginTop: 3 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 8, maxWidth: '45%' },
  statusSynced: { backgroundColor: C.mint },
  statusPending: { backgroundColor: C.amberBg },
  badgeText: { fontSize: 11, fontWeight: '700', flexShrink: 1 },
  outcomeChip: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, marginTop: 13 },
  outcomeText: { fontSize: 11, fontWeight: '700' },
  note: { color: C.ink, fontSize: 14, lineHeight: 20, marginTop: 9 },
  cardDivider: { height: 1, backgroundColor: '#EEF2F0', marginTop: 12, marginBottom: 10 },
  delivery: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  deliveryText: { fontSize: 11, color: C.muted, fontWeight: '600' },
  deliveryLine: { width: 12, height: 1, backgroundColor: C.line, marginHorizontal: 2 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 22, minHeight: 170, backgroundColor: C.white, borderColor: C.line, borderWidth: 1, borderRadius: 18 },
  emptyIcon: { width: 58, height: 58, borderRadius: 19, backgroundColor: C.mint, alignItems: 'center', justifyContent: 'center', marginBottom: 11 },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: C.ink, textAlign: 'center' },
  emptyCopy: { fontSize: 13, lineHeight: 19, marginTop: 6, textAlign: 'center', color: C.muted, maxWidth: 275 },
  footer: { paddingHorizontal: 20, paddingVertical: 12, backgroundColor: C.white, borderTopWidth: 1, borderTopColor: C.line },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, minHeight: 56, backgroundColor: C.teal, paddingHorizontal: 14, borderRadius: 15 },
  primaryText: { fontSize: 16, color: C.white, fontWeight: '800' },
  footerHint: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 9 },
  footerText: { fontSize: 11, color: C.muted, fontWeight: '500' },
  formTopbar: { flexDirection: 'row', alignItems: 'center', gap: 11, height: 70, paddingHorizontal: 20 },
  backButton: { width: 44, height: 44, borderRadius: 14, backgroundColor: C.white, borderColor: C.line, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  navTitle: { fontSize: 19, color: C.ink, fontWeight: '800', flex: 1 },
  draftStatus: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: C.mint, borderRadius: 20, paddingVertical: 8, paddingHorizontal: 9 },
  draftStatusText: { fontSize: 11, fontWeight: '700' },
  formContent: { paddingHorizontal: 20, paddingBottom: 24 },
  formHeading: { marginTop: 9, marginBottom: 15 },
  subtitle: { fontSize: 14, lineHeight: 20, color: C.muted, marginTop: 5 },
  formNotice: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#E2F2E9', borderRadius: 15, padding: 13, marginBottom: 15 },
  noticeText: { fontSize: 12, color: C.ink, flex: 1, lineHeight: 18, fontWeight: '600' },
  formCard: { padding: 15, backgroundColor: C.white, borderRadius: 20, borderWidth: 1, borderColor: C.line },
  fieldLabel: { color: C.ink, fontSize: 14, fontWeight: '800', marginBottom: 10 },
  required: { color: C.teal },
  optional: { color: C.muted, fontWeight: '500', fontSize: 12 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: C.background, borderColor: C.line, borderWidth: 1, borderRadius: 13, minHeight: 53, paddingHorizontal: 12, marginBottom: 22 },
  input: { flex: 1, fontSize: 15, color: C.ink, minHeight: 50, paddingVertical: 10 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 21 },
  option: { width: '48%', flexGrow: 1, borderWidth: 1, borderColor: C.line, borderRadius: 13, backgroundColor: C.white, minHeight: 89, padding: 10, justifyContent: 'space-between', gap: 8 },
  optionSelected: { borderColor: C.teal, backgroundColor: '#F0F9F4', borderWidth: 1.5 },
  optionIcon: { width: 35, height: 35, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  optionText: { fontSize: 12, fontWeight: '700', color: C.ink, lineHeight: 16 },
  radio: { width: 17, height: 17, borderRadius: 9, borderColor: '#CDDCD4', borderWidth: 1.5, position: 'absolute', top: 11, right: 11, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { borderColor: C.teal },
  radioDot: { width: 8, height: 8, backgroundColor: C.teal, borderRadius: 4 },
  labelRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  counter: { color: C.muted, fontSize: 11 },
  textarea: { backgroundColor: C.background, borderColor: C.line, borderWidth: 1, borderRadius: 13, minHeight: 112, padding: 13, textAlignVertical: 'top', color: C.ink, fontSize: 14, lineHeight: 20 },
  discardArea: { marginTop: 10, alignItems: 'center' },
  discardButton: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 15, minHeight: 44 },
  discardText: { color: C.muted, fontSize: 13, fontWeight: '700' },
  confirmBox: { padding: 13, backgroundColor: C.white, borderWidth: 1, borderColor: C.line, borderRadius: 13, alignSelf: 'stretch' },
  confirmText: { fontSize: 14, fontWeight: '700', color: C.ink },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  smallAction: { paddingHorizontal: 10, minHeight: 44, justifyContent: 'center' },
  keepText: { color: C.teal, fontWeight: '700', fontSize: 13 },
  deleteText: { color: C.red, fontWeight: '700', fontSize: 13 },
  inlineError: { flexDirection: 'row', gap: 9, alignItems: 'center', backgroundColor: C.redBg, borderRadius: 12, padding: 12, marginTop: 12 },
  errorText: { color: C.red, fontSize: 13, lineHeight: 19, flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }
});
