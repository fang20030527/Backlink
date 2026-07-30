import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAsyncAction } from '../../src/ui/hooks/useAsyncAction';

describe('useAsyncAction', () => {
  it('tracks pending and success while rejecting duplicate runs', async () => {
    let finish!: () => void;
    const action = vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    const { result } = renderHook(() => useAsyncAction('操作成功'));

    let first!: Promise<boolean>;
    let duplicate!: Promise<boolean>;
    act(() => {
      first = result.current.run(action);
      duplicate = result.current.run(action);
    });

    expect(result.current.status).toBe('pending');
    expect(action).toHaveBeenCalledOnce();
    await expect(duplicate).resolves.toBe(false);

    await act(async () => finish());
    await expect(first).resolves.toBe(true);
    expect(result.current).toMatchObject({
      status: 'success',
      message: '操作成功',
    });
  });

  it('turns an Error into visible failure state', async () => {
    const { result } = renderHook(() => useAsyncAction('操作成功'));

    await act(async () => {
      await result.current.run(async () => {
        throw new Error('授权失败');
      });
    });

    expect(result.current).toMatchObject({
      status: 'error',
      message: '授权失败',
    });
  });
});
