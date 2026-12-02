import { describe, expect, it } from 'vitest';
import { detectTextFormat, parseCsv, todoLines, toggleTodo, updateTodo } from './text-formats';
describe('source-preserving text formats', () => {
  it('parses quoted CSV, embedded newlines and escaped quotes without executing cells', () => {
    expect(parseCsv('name;value\r\n"الف;ب";"a\n""b"""\r\n=SUM(A1);12').rows).toEqual([['name', 'value'], ['الف;ب', 'a\n"b"'], ['=SUM(A1)', '12']]);
    expect(() => parseCsv('"unterminated')).toThrow('CSV_INVALID');
    expect(detectTextFormat('TODO.txt')).toBe('todo');
    expect(detectTextFormat('test.rs')).toBe('code');
  });
  it('patches one task priority and due date while preserving other tasks and CRLF', () => {
    const source = '(B) کار +خانه @گوشی due:2026-12-03\r\nx 2026-12-01 قبلی\r\n';
    const [task] = todoLines(source);
    expect(task).toMatchObject({ priority: 'B', projects: ['خانه'], contexts: ['گوشی'], due: '2026-12-03' });
    const updated = updateTodo(source, task, { priority: 'A', due: '2026-12-05' });
    expect(updated).toBe('(A) کار +خانه @گوشی due:2026-12-05\r\nx 2026-12-01 قبلی\r\n');
    expect(toggleTodo(updated, todoLines(updated)[0], '2026-12-02')).toBe('x 2026-12-02 ' + updated);
    expect(() => updateTodo(source + 'new', { ...task, text: 'stale' }, { priority: 'A' })).toThrow('STALE_TASK');
    expect(() => updateTodo(source, task, { due: '2026-02-31' })).toThrow('TODO_INVALID');
  });
});
