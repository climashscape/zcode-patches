/**
 * Main-world shim that routes `navigator.credentials.create/get` with
 * `publicKey` options to the env-browser authenticator through the preload
 * bridge (`window.__zcodePasskey`). Injected at document-start before any page
 * script runs; `toJSON()` mirrors the WebAuthn L3 serializer so libraries such
 * as SimpleWebAuthn can consume the returned credentials.
 */
export const WEBAUTHN_SHIM_SCRIPT = String.raw`
(function () {
  'use strict';
  if (window.__zcodePasskeyInstalled === true) return;
  var bridge = window.__zcodePasskey;
  if (!bridge || typeof bridge.create !== 'function' || typeof bridge.get !== 'function') return;
  var container = navigator && navigator.credentials;
  if (!container || typeof container.create !== 'function' || typeof container.get !== 'function') return;

  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function bytesToB64Url(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i];
      var b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
      var b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      var triple = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(triple >> 18) & 63];
      out += B64_CHARS[(triple >> 12) & 63];
      if (i + 1 < bytes.length) out += B64_CHARS[(triple >> 6) & 63];
      if (i + 2 < bytes.length) out += B64_CHARS[triple & 63];
    }
    return out;
  }

  function b64ToBytes(text) {
    var s = String(text).replace(/-/g, '+').replace(/_/g, '/');
    var pad = s.length % 4;
    if (pad === 1) throw new Error('invalid base64url');
    if (pad) s += '===='.slice(pad);
    var bin = atob(s);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function b64ToBuffer(text) {
    var bytes = b64ToBytes(text);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  function fieldToB64(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    try {
      if (value instanceof ArrayBuffer) return bytesToB64Url(new Uint8Array(value));
      if (ArrayBuffer.isView(value)) {
        return bytesToB64Url(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      }
    } catch (error) {
      return '';
    }
    return '';
  }

  function makeError(name, message) {
    var text = message || 'The operation is not allowed.';
    try {
      var DomError = window.DOMException;
      if (typeof DomError === 'function') return new DomError(text, name || 'NotAllowedError');
    } catch (error) {}
    var err = new Error(text);
    try {
      err.name = name || 'NotAllowedError';
    } catch (error) {}
    return err;
  }

  function serializeCreation(options) {
    var pub = options.publicKey || {};
    var user = pub.user || {};
    var rp = pub.rp || {};
    var exclude = Array.isArray(pub.excludeCredentials) ? pub.excludeCredentials : [];
    var params = Array.isArray(pub.pubKeyCredParams) ? pub.pubKeyCredParams : [];
    return {
      challenge: fieldToB64(pub.challenge),
      rp: {
        id: typeof rp.id === 'string' ? rp.id : void 0,
        name: typeof rp.name === 'string' ? rp.name : void 0,
      },
      user: {
        id: fieldToB64(user.id),
        name: typeof user.name === 'string' ? user.name : '',
        displayName: typeof user.displayName === 'string' ? user.displayName : '',
      },
      pubKeyCredParams: params.map(function (item) {
        return { type: item && item.type, alg: item && item.alg };
      }),
      excludeCredentials: exclude.map(function (item) {
        return { type: item && item.type, id: fieldToB64(item && item.id), transports: item && item.transports };
      }),
      authenticatorSelection: pub.authenticatorSelection || null,
      attestation: typeof pub.attestation === 'string' ? pub.attestation : void 0,
      timeout: typeof pub.timeout === 'number' ? pub.timeout : void 0,
    };
  }

  function serializeRequest(options) {
    var pub = options.publicKey || {};
    var allow = Array.isArray(pub.allowCredentials) ? pub.allowCredentials : [];
    return {
      challenge: fieldToB64(pub.challenge),
      rpId: typeof pub.rpId === 'string' ? pub.rpId : void 0,
      userVerification: typeof pub.userVerification === 'string' ? pub.userVerification : void 0,
      timeout: typeof pub.timeout === 'number' ? pub.timeout : void 0,
      allowCredentials: allow.map(function (item) {
        return { type: item && item.type, id: fieldToB64(item && item.id), transports: item && item.transports };
      }),
    };
  }

  function fromAttestation(result) {
    var response = {
      clientDataJSON: b64ToBuffer(result.clientDataJSON),
      attestationObject: b64ToBuffer(result.attestationObject),
      getTransports: function () {
        return Array.isArray(result.transports) ? result.transports.slice() : ['internal'];
      },
      getPublicKeyAlgorithm: function () {
        return typeof result.publicKeyAlgorithm === 'number' ? result.publicKeyAlgorithm : -7;
      },
      getPublicKey: function () {
        return result.publicKey ? b64ToBuffer(result.publicKey) : null;
      },
      getAuthenticatorData: function () {
        return result.authenticatorData ? b64ToBuffer(result.authenticatorData) : null;
      },
    };
    var credential = {
      id: result.id,
      rawId: b64ToBuffer(result.rawId || result.id),
      type: 'public-key',
      authenticatorAttachment: result.authenticatorAttachment || 'platform',
      response: response,
      getClientExtensionResults: function () {
        return {};
      },
    };
    credential.toJSON = function () {
      return {
        id: credential.id,
        rawId: bytesToB64Url(new Uint8Array(credential.rawId)),
        type: 'public-key',
        authenticatorAttachment: credential.authenticatorAttachment,
        clientExtensionResults: {},
        response: {
          clientDataJSON: result.clientDataJSON,
          attestationObject: result.attestationObject,
          transports: response.getTransports(),
          authenticatorData: result.authenticatorData,
          publicKey: result.publicKey,
          publicKeyAlgorithm: result.publicKeyAlgorithm,
        },
      };
    };
    return credential;
  }

  function fromAssertion(result) {
    var response = {
      clientDataJSON: b64ToBuffer(result.clientDataJSON),
      authenticatorData: b64ToBuffer(result.authenticatorData),
      signature: b64ToBuffer(result.signature),
      userHandle: result.userHandle ? b64ToBuffer(result.userHandle) : null,
    };
    var credential = {
      id: result.id,
      rawId: b64ToBuffer(result.rawId || result.id),
      type: 'public-key',
      authenticatorAttachment: result.authenticatorAttachment || 'platform',
      response: response,
      getClientExtensionResults: function () {
        return {};
      },
    };
    credential.toJSON = function () {
      return {
        id: credential.id,
        rawId: bytesToB64Url(new Uint8Array(credential.rawId)),
        type: 'public-key',
        authenticatorAttachment: credential.authenticatorAttachment,
        clientExtensionResults: {},
        response: {
          clientDataJSON: result.clientDataJSON,
          authenticatorData: result.authenticatorData,
          signature: result.signature,
          userHandle: result.userHandle || null,
        },
      };
    };
    return credential;
  }

  function invoke(op, request) {
    return Promise.resolve()
      .then(function () {
        return op === 'create' ? bridge.create(request) : bridge.get(request);
      })
      .then(function (result) {
        if (!result || result.ok !== true) {
          var failure = result && result.error ? result.error : {};
          throw makeError(failure.name || 'NotAllowedError', failure.message || '');
        }
        return result.credential;
      });
  }

  var originalCreate = container.create.bind(container);
  var originalGet = container.get.bind(container);

  function shimCreate(options) {
    if (!options || !options.publicKey) return originalCreate(options);
    var request;
    try {
      request = serializeCreation(options);
    } catch (error) {
      return Promise.reject(makeError('NotSupportedError', String((error && error.message) || error)));
    }
    return invoke('create', request).then(fromAttestation);
  }

  function shimGet(options) {
    if (!options || !options.publicKey) return originalGet(options);
    var request;
    try {
      request = serializeRequest(options);
    } catch (error) {
      return Promise.reject(makeError('NotSupportedError', String((error && error.message) || error)));
    }
    return invoke('get', request).then(fromAssertion);
  }

  var installed = false;
  try {
    Object.defineProperty(container, 'create', {
      value: shimCreate,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(container, 'get', { value: shimGet, configurable: true, writable: true });
    installed = container.create === shimCreate && container.get === shimGet;
  } catch (error) {
    installed = false;
  }
  if (!installed) {
    try {
      var proto = Object.getPrototypeOf(container);
      if (proto) {
        Object.defineProperty(proto, 'create', {
          value: shimCreate,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(proto, 'get', { value: shimGet, configurable: true, writable: true });
        installed = container.create === shimCreate && container.get === shimGet;
      }
    } catch (error) {
      installed = false;
    }
  }
  if (!installed) {
    try {
      var patched = Object.create(container);
      Object.defineProperty(patched, 'create', {
        value: shimCreate,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(patched, 'get', { value: shimGet, configurable: true, writable: true });
      Object.defineProperty(navigator, 'credentials', { value: patched, configurable: true });
      installed = navigator.credentials === patched;
    } catch (error) {
      installed = false;
    }
  }
  if (!installed) return;

  if (typeof window.PublicKeyCredential === 'function') {
    try {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = function () {
        return Promise.resolve(true);
      };
    } catch (error) {}
    try {
      window.PublicKeyCredential.isConditionalMediationAvailable = function () {
        return Promise.resolve(false);
      };
    } catch (error) {}
  } else {
    try {
      var ShimPublicKeyCredential = function () {};
      ShimPublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = function () {
        return Promise.resolve(true);
      };
      ShimPublicKeyCredential.isConditionalMediationAvailable = function () {
        return Promise.resolve(false);
      };
      window.PublicKeyCredential = ShimPublicKeyCredential;
    } catch (error) {}
  }
  window.__zcodePasskeyInstalled = true;
})();
`;
