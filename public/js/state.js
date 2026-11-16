export const state = { room: null, connected: false, offset: 0, latency: null, selected: null, busy: false };
export function applyRoom(room) {
  if (state.room?.code === room.code && room.version <= state.room.version) return false;
  if (state.room?.matchId !== room.matchId || state.room?.roundId !== room.roundId) state.selected = null;
  state.room = room;
  return true;
}
export function resetRoom() { state.room = null; state.selected = null; state.busy = false; }
