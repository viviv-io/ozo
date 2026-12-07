// ozo app: Web MIDI and (for the Push 2 display) WebUSB inside WKWebView, backed by CoreMIDI and IOUSBHost in the
// app. Shaped like Chrome's: navigator.requestMIDIAccess({ sysex }) gives a MIDIAccess with inputs and outputs Maps,
// ports with id, name, manufacturer, state and connection, onmidimessage and statechange events, output.send().
// Granted without a prompt for ozo's own pages (the app checks the origin of every call).
(function () {
  'use strict';
  var h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ozoNative;
  if (!h || window.__ozoNative) return;
  var call = function (msg) { return h.postMessage(msg); };
  var dom = function (e) {
    var s = String((e && e.message) || e), i = s.indexOf(': ');
    var name = i > 0 && /^[A-Za-z]+Error$/.test(s.slice(0, i)) ? s.slice(0, i) : 'InvalidStateError';
    return new DOMException(i > 0 ? s.slice(i + 2) : s, name);
  };
  var parts = (typeof __ozoShimParts === 'string' ? __ozoShimParts : 'midi,usb').split(',');
  window.__ozoNative = { app: 'ozo', midi: parts.indexOf('midi') >= 0, usb: parts.indexOf('usb') >= 0 };
  if (parts.indexOf('midi') >= 0) (function () {
  /* ---- Web MIDI ------------------------------------------------------------------------------------------------ */

  var accesses = [];
  function fire(target, type, ev) {
    var fn = target['on' + type];
    if (typeof fn === 'function') { try { fn.call(target, ev); } catch (err) { console.error(err); } }
    target.dispatchEvent(ev);
  }
  function connectionEvent(port) { var e = new Event('statechange'); e.port = port; return e; }

  class OzoMIDIPort extends EventTarget {
    constructor(access, type, d) {
      super();
      this._access = access; this.type = type; this.id = d.id; this.name = d.name; this.manufacturer = d.manufacturer;
      this.version = ''; this.state = 'connected'; this.connection = 'closed'; this.onstatechange = null;
    }
    _setConnection(c) {
      if (this.connection === c) return;
      this.connection = c;
      fire(this, 'statechange', connectionEvent(this));
      fire(this._access, 'statechange', connectionEvent(this));
    }
    open() { if (this.state === 'connected') this._setConnection('open'); else this._setConnection('pending'); return Promise.resolve(this); }
    close() { this._setConnection('closed'); return Promise.resolve(this); }
  }
  class OzoMIDIInput extends OzoMIDIPort {
    constructor(a, d) { super(a, 'input', d); this._onmsg = null; }
    get onmidimessage() { return this._onmsg; }
    set onmidimessage(fn) { this._onmsg = fn; if (fn) this.open(); }
    addEventListener(type, fn, o) { super.addEventListener(type, fn, o); if (type === 'midimessage') this.open(); }
    _deliver(bytes) {
      if (this.connection !== 'open') return;
      var e = new Event('midimessage');
      e.data = Uint8Array.from(bytes);
      e.receivedTime = e.timeStamp;
      fire(this, 'midimessage', e);
    }
  }
  class OzoMIDIOutput extends OzoMIDIPort {
    constructor(a, d) { super(a, 'output', d); }
    send(data, timestamp) {
      var bytes = Array.from(data, function (b) { return b & 0xff; });
      if (!bytes.length) return;
      if (bytes[0] === 0xf0 && !this._access.sysexEnabled) throw new DOMException('SysEx needs requestMIDIAccess({ sysex: true })', 'InvalidAccessError');
      if (this.state !== 'connected') throw new DOMException('The output is disconnected', 'InvalidStateError');
      if (this.connection !== 'open') this.open();
      var id = this.id, go = function () { call({ op: 'midiSend', id: id, data: bytes }).catch(function () {}); };
      var wait = timestamp ? timestamp - performance.now() : 0;
      if (wait > 1) setTimeout(go, wait); else go();
    }
    clear() {}
  }
  class OzoMIDIAccess extends EventTarget {
    constructor(sysex) { super(); this.sysexEnabled = !!sysex; this.inputs = new Map(); this.outputs = new Map(); this.onstatechange = null; }
    _update(list) {
      var self = this;
      [['inputs', list.inputs, OzoMIDIInput], ['outputs', list.outputs, OzoMIDIOutput]].forEach(function (k) {
        var map = self[k[0]], seen = {};
        (k[1] || []).forEach(function (d) {
          seen[d.id] = 1;
          var p = map.get(d.id);
          if (!p) { p = new k[2](self, d); map.set(d.id, p); if (self._ready) { fire(self, 'statechange', connectionEvent(p)); } }
          else if (p.state !== 'connected') {
            p.state = 'connected';
            if (p.connection === 'pending') p.connection = 'open';
            fire(p, 'statechange', connectionEvent(p)); fire(self, 'statechange', connectionEvent(p));
          }
        });
        map.forEach(function (p, id) {
          if (seen[id] || p.state === 'disconnected') return;
          p.state = 'disconnected';
          if (p.connection === 'open') p.connection = 'pending';
          fire(p, 'statechange', connectionEvent(p)); fire(self, 'statechange', connectionEvent(p));
        });
      });
      this._ready = true;
    }
  }

  window.__ozoMIDI = {
    devices: function (list) { accesses.forEach(function (a) { a._update(list); }); },
    recv: function (batch) {
      for (var i = 0; i < batch.length; i++) {
        var id = batch[i][0], bytes = batch[i][1];
        for (var j = 0; j < accesses.length; j++) {
          var a = accesses[j];
          if (bytes[0] === 0xf0 && !a.sysexEnabled) continue;
          var p = a.inputs.get(id);
          if (p) p._deliver(bytes);
        }
      }
    },
  };
  Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', {
    configurable: true, writable: true,
    value: function requestMIDIAccess(options) {
      return call({ op: 'midiAccess' }).then(function (list) {
        var a = new OzoMIDIAccess(options && options.sysex);
        a._update(list);
        accesses.push(a);
        return a;
      }, function (e) { throw dom(e); });
    },
  });
  if (window.MIDIMessageEvent === undefined) window.MIDIMessageEvent = Event;
  })();
  if (parts.indexOf('usb') >= 0) (function () {

  /* ---- WebUSB (the Push 2 display) ----------------------------------------------------------------------------- */

  function b64(u8) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  }
  class OzoUSBDevice {
    constructor(d) {
      Object.assign(this, d);
      this.opened = false; this.configuration = { configurationValue: 1 }; this._claimed = {};
    }
    open() { this.opened = true; return Promise.resolve(); }
    close() {
      var self = this; this.opened = false;
      var any = Object.keys(this._claimed).length > 0; this._claimed = {};
      return any ? call({ op: 'usbRelease' }).then(function () {}, function () {}) : Promise.resolve();
    }
    selectConfiguration(n) { this.configuration = { configurationValue: n }; return Promise.resolve(); }
    claimInterface(n) {
      if (!this.opened) return Promise.reject(new DOMException('The device must be opened first.', 'InvalidStateError'));
      var self = this;
      return call({ op: 'usbClaim', vendorId: this.vendorId, productId: this.productId, interface: n })
        .then(function () { self._claimed[n] = 1; }, function (e) { throw dom(e); });
    }
    releaseInterface(n) { delete this._claimed[n]; return call({ op: 'usbRelease' }).then(function () {}, function () {}); }
    transferOut(endpoint, data) {
      var u8 = data instanceof Uint8Array ? data : new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
      return call({ op: 'usbOut', endpoint: endpoint, b64: b64(u8) })
        .then(function (n) { return { status: 'ok', bytesWritten: n }; }, function (e) { throw dom(e); });
    }
  }
  var usb = new EventTarget();
  usb.requestDevice = function (options) {
    return call({ op: 'usbDevices', filters: (options && options.filters) || [] }).then(function (list) {
      if (!list.length) throw new DOMException('No device selected.', 'NotFoundError');
      return new OzoUSBDevice(list[0]);
    }, function (e) { throw dom(e); });
  };
  usb.getDevices = function () {
    return call({ op: 'usbDevices', filters: [] }).then(function (list) { return list.map(function (d) { return new OzoUSBDevice(d); }); });
  };
  Object.defineProperty(Navigator.prototype, 'usb', { configurable: true, get: function () { return usb; } });
  })();
})();
