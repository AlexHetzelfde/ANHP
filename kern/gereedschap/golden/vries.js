// golden/vries.js — voorlader voor het vangnet: vaste klok, dicht netwerk.
// Gebruik: node --require /pad/naar/vries.js <startbestand>
"use strict";
const VAST = Date.parse(process.env.GOLDEN_TIJD || "2026-12-01T13:00:00.000Z");
const EchteDate = Date;
class VasteDate extends EchteDate {
  constructor(...a) { if (a.length === 0) super(VAST); else super(...a); }
  static now() { return VAST; }
}
globalThis.Date = VasteDate;

const net = require("net");
const tls = require("tls");
const http = require("http");
const https = require("https");
const dicht = () => { const e = new Error("netwerk geblokkeerd (golden-run)"); e.code = "ECONNREFUSED"; return e; };
globalThis.fetch = async () => { throw dicht(); };
net.connect = net.createConnection = () => { throw dicht(); };
tls.connect = () => { throw dicht(); };
http.request = http.get = https.request = https.get = () => { throw dicht(); };
net.Socket.prototype.connect = function () { process.nextTick(() => this.destroy(dicht())); return this; };
