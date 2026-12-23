/**
 * Deliberate conservative policy: raw-text elements (`script`, `style`, `textarea`, `title`)
 * skip body scanning, whereas `<noscript>` and `<template>` bodies ARE scanned because
 * DOMPurify unwraps `<noscript>` (preventing real `style` attribute leaks) and `<template>`
 * is stripped by DOMPurify and GitHub.
 */
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

function findTagEnd(html, start) {
  let quote = '';
  let afterEquals = false;
  let inUnquotedValue = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (inUnquotedValue) {
      if (char === '>') return index;
      if (/\s/.test(char)) inUnquotedValue = false;
      continue;
    }
    if (char === '>') return index;
    if (char === '=') {
      afterEquals = true;
      continue;
    }
    if (afterEquals) {
      if (char === '"' || char === "'") {
        quote = char;
        afterEquals = false;
      } else if (!/\s/.test(char)) {
        inUnquotedValue = true;
        afterEquals = false;
      }
    }
  }
  return -1;
}

function findCommentEnd(html, start) {
  if (html.startsWith('<!-->', start)) return start + 5;
  if (html.startsWith('<!--->', start)) return start + 6;
  const normal = html.indexOf('-->', start + 4);
  const bang = html.indexOf('--!>', start + 4);
  let end = -1;
  if (normal !== -1) end = normal + 3;
  if (bang !== -1 && (end === -1 || bang + 4 < end)) end = bang + 4;
  return end;
}

function cleanStartTag(tag) {
  let index = 1;
  while (index < tag.length - 1 && !/[\s/>]/.test(tag[index])) index += 1;
  let result = tag.slice(0, index);
  while (index < tag.length - 1) {
    const whitespaceStart = index;
    while (index < tag.length - 1 && /\s/.test(tag[index])) index += 1;
    const whitespace = tag.slice(whitespaceStart, index);
    if (index >= tag.length - 1) {
      result += whitespace;
      break;
    }
    if (tag[index] === '/' || tag[index] === '=') {
      result += whitespace + tag[index];
      index += 1;
      continue;
    }
    const nameStart = index;
    while (index < tag.length - 1 && !/[\s=/>]/.test(tag[index])) index += 1;
    const name = tag.slice(nameStart, index);
    let end = index;
    while (end < tag.length - 1 && /\s/.test(tag[end])) end += 1;
    if (tag[end] === '=') {
      end += 1;
      while (end < tag.length - 1 && /\s/.test(tag[end])) end += 1;
      const quote = tag[end];
      if (quote === '"' || quote === "'") {
        end += 1;
        while (end < tag.length - 1 && tag[end] !== quote) end += 1;
        if (end < tag.length - 1) end += 1;
      } else {
        while (end < tag.length - 1 && !/\s/.test(tag[end]) && tag[end] !== '>') end += 1;
      }
    }
    const rawAttribute = tag.slice(nameStart, end);
    if (name.toLowerCase() !== 'style') result += whitespace + rawAttribute;
    index = end > nameStart ? end : nameStart + 1;
  }
  return `${result}>`;
}

function startTagHasStyleAttribute(tag) {
  let index = 1;
  while (index < tag.length - 1 && !/[\s/>]/.test(tag[index])) index += 1;
  while (index < tag.length - 1) {
    while (index < tag.length - 1 && /\s/.test(tag[index])) index += 1;
    if (index >= tag.length - 1) break;
    if (tag[index] === '/' || tag[index] === '=') {
      index += 1;
      continue;
    }
    const nameStart = index;
    while (index < tag.length - 1 && !/[\s=/>]/.test(tag[index])) index += 1;
    const name = tag.slice(nameStart, index);
    let end = index;
    while (end < tag.length - 1 && /\s/.test(tag[end])) end += 1;
    if (tag[end] === '=') {
      end += 1;
      while (end < tag.length - 1 && /\s/.test(tag[end])) end += 1;
      const quote = tag[end];
      if (quote === '"' || quote === "'") {
        end += 1;
        while (end < tag.length - 1 && tag[end] !== quote) end += 1;
        if (end < tag.length - 1) end += 1;
      } else {
        while (end < tag.length - 1 && !/\s/.test(tag[end]) && tag[end] !== '>') end += 1;
      }
    }
    if (name.toLowerCase() === 'style') return true;
    index = end > nameStart ? end : nameStart + 1;
  }
  return false;
}

export function stripStylesFromHtml(html) {
  let result = '';
  let index = 0;
  while (index < html.length) {
    const tagStart = html.indexOf('<', index);
    if (tagStart === -1) {
      result += html.slice(index);
      break;
    }
    result += html.slice(index, tagStart);

    if (html.startsWith('<!--', tagStart)) {
      const end = findCommentEnd(html, tagStart);
      if (end === -1) {
        result += html.slice(tagStart);
        break;
      }
      result += html.slice(tagStart, end);
      index = end;
      continue;
    }
    if (html.startsWith('</', tagStart) || html.startsWith('<!', tagStart) || html.startsWith('<?', tagStart)) {
      const end = html.indexOf('>', tagStart + 2);
      const stop = end === -1 ? html.length : end + 1;
      result += html.slice(tagStart, stop);
      index = stop;
      continue;
    }
    if (!/[A-Za-z]/.test(html[tagStart + 1] || '')) {
      result += '<';
      index = tagStart + 1;
      continue;
    }

    const tagEnd = findTagEnd(html, tagStart + 1);
    if (tagEnd === -1) {
      result += html.slice(tagStart);
      break;
    }
    const rawTag = html.slice(tagStart, tagEnd + 1);
    result += cleanStartTag(rawTag);
    index = tagEnd + 1;

    const tagName = rawTag.slice(1).match(/^[^\s/>]+/)?.[0]?.toLowerCase() || '';
    if (RAW_TEXT_TAGS.has(tagName)) {
      const rest = html.slice(index);
      const closing = new RegExp(`</${tagName}(?=[\\s/>])`, 'i').exec(rest);
      if (!closing) {
        result += rest;
        break;
      }
      const closeStart = index + closing.index;
      result += html.slice(index, closeStart);
      index = closeStart;
    }
  }
  return result;
}

export function htmlHasStyleAttribute(html) {
  let index = 0;
  while (index < html.length) {
    const tagStart = html.indexOf('<', index);
    if (tagStart === -1) return false;

    if (html.startsWith('<!--', tagStart)) {
      const end = findCommentEnd(html, tagStart);
      if (end === -1) return false;
      index = end;
      continue;
    }
    if (html.startsWith('</', tagStart) || html.startsWith('<!', tagStart) || html.startsWith('<?', tagStart)) {
      const end = html.indexOf('>', tagStart + 2);
      if (end === -1) return false;
      index = end + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(html[tagStart + 1] || '')) {
      index = tagStart + 1;
      continue;
    }

    const tagEnd = findTagEnd(html, tagStart + 1);
    if (tagEnd === -1) return false;
    const rawTag = html.slice(tagStart, tagEnd + 1);
    if (startTagHasStyleAttribute(rawTag)) return true;
    index = tagEnd + 1;

    const tagName = rawTag.slice(1).match(/^[^\s/>]+/)?.[0]?.toLowerCase() || '';
    if (RAW_TEXT_TAGS.has(tagName)) {
      const rest = html.slice(index);
      const closing = new RegExp(`</${tagName}(?=[\\s/>])`, 'i').exec(rest);
      if (!closing) return false;
      index += closing.index;
    }
  }
  return false;
}
