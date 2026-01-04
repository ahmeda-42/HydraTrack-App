import React, { useEffect, useState, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, TextInput, FlatList, Alert, Platform, ScrollView } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';

/*
HydraTrack - React Native (Expo) App.js

Features implemented:
- Log water (mL / oz) with quick buttons + custom input
- Daily goal & progress bar
- Per-day history persisted with AsyncStorage
- Local notifications using expo-notifications (scheduled reminders)
- Settings to enable/disable reminders, set interval, change unit and daily goal

To Run on Expo:
1. Run: npx expo start
2. Open up app on Mac or iPhone
  a. Press i for demo on Mac
  b. Click link genrated on iPhone with Expo Go downloaded
*/

// Helpers
const STORAGE_KEY = 'hydra:tracks';
const SETTINGS_KEY = 'hydra:settings';
const toYMD = (d = new Date()) => d.toISOString().slice(0, 10);
const ML_PER_OZ = 29.5735;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export default function App() {
  // Settings
  const [unit, setUnit] = useState('ml'); // 'ml' or 'oz'
  const [dailyGoal, setDailyGoal] = useState(2000); // in ml
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderIntervalMin, setReminderIntervalMin] = useState(60);

  // Tracking
  const [history, setHistory] = useState({});
  const [todayList, setTodayList] = useState([]);
  const [dateKey, setDateKey] = useState(toYMD());

  // UI
  const quickAmountsMl = [150, 250, 350, 500];
  const [customAmount, setCustomAmount] = useState('250');

  // Notifications
  const scheduledIdsRef = useRef([]);

  // --- Load stored data on mount ---
  useEffect(() => {
    (async () => {
      try {
        const s = await AsyncStorage.getItem(SETTINGS_KEY);
        if (s) {
          const js = JSON.parse(s);
          if (js.unit) setUnit(js.unit);
          if (js.dailyGoal) setDailyGoal(js.dailyGoal);
          if (typeof js.reminderEnabled === 'boolean') setReminderEnabled(js.reminderEnabled);
          if (js.reminderIntervalMin) setReminderIntervalMin(js.reminderIntervalMin);
        }

        const st = await AsyncStorage.getItem(STORAGE_KEY);
        if (st) {
          const js = JSON.parse(st);
          setHistory(js || {});
          const today = toYMD();
          if (js && js[today]) setTodayList(js[today]);
        }

        // request permission for notifications
        await ensureNotificationPermissions();

        // schedule reminders if enabled
        if (reminderEnabled) {
          await scheduleReminders();
        }
      } catch (e) {
        console.warn('load error', e);
      }
    })();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save settings when changed
  useEffect(() => {
    AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify({ unit, dailyGoal, reminderEnabled, reminderIntervalMin }));
  }, [unit, dailyGoal, reminderEnabled, reminderIntervalMin]);

  // Save history when changed
  useEffect(() => {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(history));
  }, [history]);

  // When reminder setting changes, (re)schedule notifications
  useEffect(() => {
    (async () => {
      if (reminderEnabled) await scheduleReminders();
      else await cancelScheduledReminders();
    })();
  }, [reminderEnabled, reminderIntervalMin]);

  // If day changes, update today's list
  useEffect(() => {
    const today = toYMD();
    if (today !== dateKey) {
      setDateKey(today);
      setTodayList(history[today] || []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history]);

  // --- Notification helpers ---
  async function ensureNotificationPermissions() {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      const res = await Notifications.requestPermissionsAsync();
      if (res.status !== 'granted') {
        Alert.alert('Notifications disabled', 'You can enable reminders in your device settings.');
      }
    }
  }

  async function scheduleReminders() {
    try {
      await cancelScheduledReminders();
      // schedule a repeating notification every reminderIntervalMin minutes
      // expo-notifications supports passing a trigger with seconds and repeats:true
      const seconds = Math.max(1, Math.floor(reminderIntervalMin * 60));
      // We'll schedule a single repeating notification. Note: on some Android versions
      // very frequent repeats may be throttled by the OS.
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'HydraTrack — time to hydrate',
          body: `Take a sip! Goal: ${formatAmount(dailyGoal, unit)}`,
        },
        trigger: { seconds, repeats: true },
      });
      scheduledIdsRef.current = [id];
    } catch (e) {
      console.warn('schedule failed', e);
    }
  }

  async function cancelScheduledReminders() {
    try {
      const ids = scheduledIdsRef.current || [];
      for (const id of ids) {
        await Notifications.cancelScheduledNotificationAsync(id);
      }
      scheduledIdsRef.current = [];
      // as a fallback cancel all scheduled
      // await Notifications.cancelAllScheduledNotificationsAsync();
    } catch (e) {
      console.warn('cancel failed', e);
    }
  }

  // --- Data helpers ---
  function formatAmount(valMl, unitPrefer) {
    if (unitPrefer === 'ml') return `${valMl} mL`;
    const oz = Math.round((valMl / ML_PER_OZ) * 10) / 10;
    return `${oz} oz`;
  }

  function mlFromInput(amount) {
    if (!amount) return 0;
    if (unit === 'ml') return Number(amount);
    return Math.round(Number(amount) * ML_PER_OZ);
  }

  function getTotalMlForDay(key = dateKey) {
    if (!history[key]) return 0;
    return history[key].reduce((s, e) => s + (e.ml || 0), 0);
  }

  function addDrink(amountMl) {
    if (!amountMl || isNaN(amountMl) || amountMl <= 0) return;
    const d = new Date();
    const key = toYMD(d);
    const entry = { ts: d.toISOString(), ml: Math.round(amountMl) };
    const next = { ...history, [key]: [...(history[key] || []), entry] };
    setHistory(next);
    if (key === dateKey) setTodayList((t) => [...t, entry]);
  }

  function undoLast() {
    const key = dateKey;
    const arr = history[key] ? [...history[key]] : [];
    if (arr.length === 0) return;
    arr.pop();
    const next = { ...history, [key]: arr };
    setHistory(next);
    setTodayList(arr);
  }

  function clearDay() {
    const key = dateKey;
    const next = { ...history, [key]: [] };
    setHistory(next);
    setTodayList([]);
  }

  // --- UI Handlers ---
  function handleQuick(amountMl) {
    addDrink(amountMl);
  }

  function handleCustomAdd() {
    const ml = mlFromInput(customAmount);
    addDrink(ml);
    setCustomAmount('');
  }

  function testReminderNow() {
    Notifications.scheduleNotificationAsync({
      content: { title: 'HydraTrack — Quick reminder', body: 'Take a sip! 💧' },
      trigger: null,
    });
  }

  // Render
  const totalTodayMl = getTotalMlForDay(dateKey);
  const pct = Math.min(100, Math.round((totalTodayMl / dailyGoal) * 100));

  function renderEntry({ item }) {
    const t = new Date(item.ts).toLocaleTimeString();
    return (
      <View style={styles.entryRow}>
        <Text style={styles.entryTime}>{t}</Text>
        <Text style={styles.entryAmount}>{formatAmount(item.ml, unit)}</Text>
      </View>
    );
  }

  function lastNDays(n = 7) {
    const out = [];
    for (let i = n - 1; i >= 0; --i) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = toYMD(d);
      out.push({ date: key, total: getTotalMlForDay(key) });
    }
    return out;
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ padding: 16 }}>
      <Text style={styles.title}>HydraTrack</Text>
      <Text style={styles.subtitle}>Track water, hit your goal, stay hydrated 🚰</Text>

      <View style={styles.card}>
        <View style={styles.rowSpace}>
          <View>
            <Text style={styles.small}>Daily goal</Text>
            <Text style={styles.large}>{formatAmount(dailyGoal, unit)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.small}>Today</Text>
            <Text style={styles.large}>{formatAmount(totalTodayMl, unit)}</Text>
            <Text style={styles.xsmall}>{pct}%</Text>
          </View>
        </View>

        <View style={styles.progressBg}>
          <View style={[styles.progressFill, { width: `${pct}%` }]} />
        </View>

        <View style={styles.quickRow}>
          {quickAmountsMl.map((q) => (
            <TouchableOpacity key={q} style={styles.quickBtn} onPress={() => handleQuick(q)}>
              <Text>{unit === 'ml' ? `${q} mL` : `${Math.round((q / ML_PER_OZ) * 10) / 10} oz`}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.customRow}>
          <TextInput
            style={styles.input}
            keyboardType="numeric"
            value={customAmount}
            placeholder={unit === 'ml' ? 'mL' : 'oz'}
            onChangeText={setCustomAmount}
          />
          <TouchableOpacity style={styles.addBtn} onPress={handleCustomAdd}>
            <Text style={{ color: 'white' }}>Add</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity style={styles.action} onPress={undoLast}><Text>Undo last</Text></TouchableOpacity>
          <TouchableOpacity style={styles.action} onPress={clearDay}><Text style={{ color: 'red' }}>Clear day</Text></TouchableOpacity>
          <TouchableOpacity style={styles.action} onPress={testReminderNow}><Text>Test reminder</Text></TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>History — {dateKey}</Text>
        {(!history[dateKey] || history[dateKey].length === 0) ? (
          <Text style={{ color: '#666', marginTop: 8 }}>No entries yet</Text>
        ) : (
          <FlatList data={history[dateKey]} renderItem={renderEntry} keyExtractor={(i) => i.ts} />
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Settings & Reminders</Text>
        <View style={styles.settingRow}>
          <Text>Unit</Text>
          <View style={styles.smallBtnsRow}>
            <TouchableOpacity onPress={() => setUnit('ml')} style={[styles.smallBtn, unit === 'ml' && styles.smallBtnActive]}><Text>mL</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setUnit('oz')} style={[styles.smallBtn, unit === 'oz' && styles.smallBtnActive]}><Text>oz</Text></TouchableOpacity>
          </View>
        </View>

        <View style={styles.settingRow}>
          <Text>Daily goal (mL)</Text>
          <TextInput style={styles.inputSmall} keyboardType="numeric" value={String(dailyGoal)} onChangeText={(t) => setDailyGoal(Number(t) || 0)} />
        </View>

        <View style={styles.settingRow}>
          <Text>Reminders</Text>
          <View style={styles.smallBtnsRow}>
            <TouchableOpacity onPress={() => setReminderEnabled(true)} style={[styles.smallBtn, reminderEnabled && styles.smallBtnActive]}><Text>On</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setReminderEnabled(false)} style={[styles.smallBtn, !reminderEnabled && styles.smallBtnActive]}><Text>Off</Text></TouchableOpacity>
          </View>
        </View>

        <View style={styles.settingRow}>
          <Text>Every (min)</Text>
          <TextInput style={styles.inputSmall} keyboardType="numeric" value={String(reminderIntervalMin)} onChangeText={(t) => setReminderIntervalMin(Number(t) || 1)} />
        </View>

        <Text style={{ marginTop: 8, color: '#666' }}>Note: Notifications require permission. Scheduled reminders are handled by the OS and will fire when the app is backgrounded or closed.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Last 7 days</Text>
        <View style={{ marginTop: 8 }}>
          {lastNDays(7).map((d) => (
            <View key={d.date} style={styles.dayRow}>
              <Text style={{ width: 110 }}>{d.date}</Text>
              <View style={styles.dayBarBg}><View style={[styles.dayBarFill, { width: `${Math.min(100, (d.total / dailyGoal) * 100)}%` }]} /></View>
              <Text style={{ width: 70, textAlign: 'right' }}>{Math.round(d.total)} mL</Text>
            </View>
          ))}
        </View>
      </View>

      <Text style={{ textAlign: 'center', marginTop: 12, color: '#666' }}>Made with 💧 — HydraTrack</Text>
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f3f4f6', paddingTop: Constants.statusBarHeight },
  title: { fontSize: 28, fontWeight: '700' },
  subtitle: { color: '#666', marginBottom: 12 },
  card: { backgroundColor: 'white', borderRadius: 12, padding: 12, marginBottom: 12, shadowColor: '#000', shadowOpacity: 0.05, elevation: 2 },
  rowSpace: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  small: { color: '#666' },
  large: { fontSize: 18, fontWeight: '600' },
  xsmall: { color: '#666', fontSize: 12 },
  progressBg: { backgroundColor: '#e6eef8', height: 10, borderRadius: 6, overflow: 'hidden', marginTop: 10 },
  progressFill: { backgroundColor: '#3b82f6', height: '100%' },
  quickRow: { flexDirection: 'row', marginTop: 12, flexWrap: 'wrap', gap: 8 },
  quickBtn: { padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#ddd', marginRight: 8, marginBottom: 8 },
  customRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  input: { borderWidth: 1, borderColor: '#ddd', padding: 8, borderRadius: 8, flex: 1, marginRight: 8 },
  addBtn: { backgroundColor: '#3b82f6', padding: 10, borderRadius: 8 },
  actionsRow: { flexDirection: 'row', marginTop: 12, justifyContent: 'space-between' },
  action: { padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#ddd' },
  entryRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 },
  entryTime: { color: '#444' },
  entryAmount: { color: '#444' },
  sectionTitle: { fontWeight: '600' },
  settingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  smallBtnsRow: { flexDirection: 'row' },
  smallBtn: { padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#ddd', marginLeft: 8 },
  smallBtnActive: { backgroundColor: '#dbeafe' },
  inputSmall: { borderWidth: 1, borderColor: '#ddd', padding: 6, borderRadius: 8, width: 90, textAlign: 'center' },
  dayRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  dayBarBg: { flex: 1, height: 12, backgroundColor: '#eef2ff', borderRadius: 6, marginHorizontal: 8, overflow: 'hidden' },
  dayBarFill: { height: '100%', backgroundColor: '#60a5fa' },
});
