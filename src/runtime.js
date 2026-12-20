import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createVisitStore, createSyncEngine } from './visits';
import { createMockApi } from './mockApi';

export const isForeground = () => AppState.currentState === 'active' || AppState.currentState === null;

export const store = createVisitStore(AsyncStorage);
let online = false;
export const setOnline = value => { online = value; };
const isOnline = () => online;
export const sync = createSyncEngine({
  store,
  // An in-flight local request may finish, but don't start another in background.
  isOnline: () => isOnline() && isForeground(),
  send: createMockApi({ storage: AsyncStorage, isOnline })
});
