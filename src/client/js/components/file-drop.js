/**
 * File drop zone + picker with BOM/encoding-aware reading.
 */
define(function () {
  'use strict';

  /**
   * Decode an ArrayBuffer to text, detecting a BOM and falling back to
   * windows-1252 when the UTF-8 decode yields replacement characters.
   * @param {ArrayBuffer} buffer
   * @returns {{content: string, encoding: string}}
   */
  function detectAndDecode(buffer) {
    var bytes = new Uint8Array(buffer);

    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return { content: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return { content: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return { content: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
    }

    var content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    var encoding = 'utf-8';
    if (content.indexOf('\uFFFD') !== -1) {
      content = new TextDecoder('windows-1252').decode(bytes);
      encoding = 'latin-1';
    }
    return { content: content, encoding: encoding };
  }

  /**
   * Read a File into `{ filename, content, encoding }`.
   * @param {File} file
   * @returns {Promise<{filename: string, content: string, encoding: string}>}
   */
  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var decoded = detectAndDecode(reader.result);
          resolve({ filename: file.name, content: decoded.content, encoding: decoded.encoding });
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = function () {
        reject(reader.error || new Error('Could not read file'));
      };
      reader.readAsArrayBuffer(file);
    });
  }

  /**
   * Wire up a drop zone and file input.
   * @param {{dropZone: HTMLElement, input: HTMLInputElement, status: HTMLElement}} refs
   * @param {(file: File) => void} onFile
   */
  function bind(refs, onFile) {
    var zone = refs.dropZone;
    var input = refs.input;

    if (input) {
      input.addEventListener('change', function () {
        if (input.files && input.files[0]) onFile(input.files[0]);
      });
    }
    if (!zone) return;

    ['dragenter', 'dragover'].forEach(function (name) {
      zone.addEventListener(name, function (event) {
        event.preventDefault();
        event.stopPropagation();
        zone.classList.add('border-primary');
      });
    });
    ['dragleave', 'drop'].forEach(function (name) {
      zone.addEventListener(name, function (event) {
        event.preventDefault();
        event.stopPropagation();
        zone.classList.remove('border-primary');
      });
    });
    zone.addEventListener('drop', function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      if (files && files[0]) onFile(files[0]);
    });
  }

  return { readFile: readFile, detectAndDecode: detectAndDecode, bind: bind };
});
