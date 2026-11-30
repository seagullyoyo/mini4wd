// Persist and read back BEFORE acknowledging deletion on the device.
function saveImportedRecord(storage, userId, incoming, deviceId, now = Date.now()) {
  if(storage.getCurrentUser().id !== userId) throw new Error("用户已切换，请重新连接设备");
  const id = "sticks3:" + incoming.deviceUid + ":" + incoming.raceId;
  const state = storage.getRaceState();
  let record = state.records.find(r => r.id === id || (r.deviceId === deviceId && r.hardwareRaceId === incoming.raceId));
  if(record) {
    if(record.durationMs !== incoming.elapsedMs || record.laps.length !== incoming.laps.length ||
      record.laps.some((l,i) => l.durationMs !== incoming.laps[i])) throw new Error("同场次已有不同成绩，已保留设备缓存");
    // Upgrade legacy saved record to the stable physical-device identifier.
    record.id = id; record.deviceUid = incoming.deviceUid; record.deviceChecksum = incoming.checksum;
  } else {
    let cumulative = 0;
    record = { id, source:"sticks3", deviceUid:incoming.deviceUid, deviceId, hardwareRaceId:incoming.raceId,
      deviceChecksum:incoming.checksum, durationMs:incoming.elapsedMs, durationTenths:Math.floor(incoming.elapsedMs/100),
      note:incoming.label || "设备成绩 #" + incoming.raceId, isMyCar:false, round:"未选择", lane:"未选择",
      finishedAt:new Date(now).toISOString(), importedAt:new Date(now).toISOString(), dateSource:"import",
      laps:incoming.laps.map(ms => { const previous=cumulative;cumulative+=ms;
        return { durationMs:ms,durationTenths:Math.floor(cumulative/100)-Math.floor(previous/100),at:"" }; }) };
    state.records.push(record);
  }
  storage.saveRaceState(state);
  const verified = storage.getRaceState().records.find(r => r.id === id);
  if(!verified || JSON.stringify(verified) !== JSON.stringify(record)) throw new Error("手机保存校验失败，设备缓存未删除");
  return record;
}
module.exports = { saveImportedRecord };
