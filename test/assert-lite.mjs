function show(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function deepEqualValue(actual, expected) {
  if (Object.is(actual, expected)) return true;
  if (typeof actual !== typeof expected) return false;
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  if (Array.isArray(actual)) {
    if (actual.length !== expected.length) return false;
    for (let index = 0; index < actual.length; index += 1) {
      if (!deepEqualValue(actual[index], expected[index])) return false;
    }
    return true;
  }
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const actualKeys = Object.keys(actual);
    const expectedKeys = Object.keys(expected);
    if (actualKeys.length !== expectedKeys.length) return false;
    for (const key of actualKeys) {
      if (!Object.prototype.hasOwnProperty.call(expected, key)) return false;
      if (!deepEqualValue(actual[key], expected[key])) return false;
    }
    return true;
  }
  return false;
}

export function equal(actual, expected, message = '') {
  if (!Object.is(actual, expected)) throw new Error((message || '相等断言失败') + '：期望 ' + show(expected) + '，实际 ' + show(actual));
}

export function deepEqual(actual, expected, message = '') {
  if (!deepEqualValue(actual, expected)) throw new Error((message || '深比较失败') + '：期望 ' + show(expected) + '，实际 ' + show(actual));
}

export function ok(value, message = '') {
  if (!value) throw new Error(message || '断言失败：值应为真');
}

export function throws(fn, part = '', message = '') {
  let error = null;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  if (!error) throw new Error(message || '断言失败：函数没有抛出异常');
  if (part && !String(error.message).includes(part)) {
    throw new Error((message || '异常内容不符') + '：期望包含 ' + show(part) + '，实际为 ' + show(error.message));
  }
  return error;
}

export async function rejects(fn, part = '', message = '') {
  let error = null;
  try {
    await fn();
  } catch (caught) {
    error = caught;
  }
  if (!error) throw new Error(message || '断言失败：Promise 没有拒绝');
  if (part && !String(error.message).includes(part)) {
    throw new Error((message || '拒绝原因不符') + '：期望包含 ' + show(part) + '，实际为 ' + show(error.message));
  }
  return error;
}

export function isTrue(value, message = '') {
  equal(value, true, message);
}
