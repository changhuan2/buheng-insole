/* These UUIDs match the companion firmware/ BLE program. V2 Wi-Fi firmware does
 * not expose this service. No Wi-Fi connection is needed by this user page. */
globalThis.BUHENG_CONFIG = Object.freeze({
  service: '7c8a1000-5f6b-4bd3-9e20-a350d28b10a1',
  status:  '7c8a1001-5f6b-4bd3-9e20-a350d28b10a1',
  event:   '7c8a1002-5f6b-4bd3-9e20-a350d28b10a1',
  command: '7c8a1003-5f6b-4bd3-9e20-a350d28b10a1',
  staleMs: 6000,
  ackMs: 6000,
  writeChunkBytes: 20,
  maxHistory: 300
});
