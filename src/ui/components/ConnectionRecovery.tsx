import { useAsyncAction } from '../hooks/useAsyncAction';

interface ConnectionRecoveryProps {
  error: string;
  connectGoogle(): Promise<void>;
  reload(): Promise<boolean>;
}

export function ConnectionRecovery({
  error,
  connectGoogle,
  reload,
}: ConnectionRecoveryProps) {
  const googleAction = useAsyncAction('Google 已连接');
  const retryAction = useAsyncAction('连接已恢复');
  const canReconnectGoogle = /Google|授权/i.test(error);

  const retry = async () => {
    googleAction.reset();
    await retryAction.run(async () => {
      if (!await reload()) {
        throw new Error('仍无法读取扩展状态，请重新连接 Google');
      }
    });
  };

  const reconnectGoogle = async () => {
    retryAction.reset();
    await googleAction.run(async () => {
      await connectGoogle();
      if (!await reload()) {
        throw new Error('Google 已授权，但扩展状态仍无法读取');
      }
    });
  };

  const action = googleAction.message
    ? googleAction
    : retryAction;

  return (
    <main className="panel-shell error-state">
      <span className="empty-mark">!</span>
      <h1>连接尚未就绪</h1>
      <p>{error}</p>
      <div className="error-actions">
        {canReconnectGoogle && (
          <button
            className="button button--primary"
            type="button"
            disabled={googleAction.status === 'pending'}
            onClick={() => void reconnectGoogle()}
          >
            {googleAction.status === 'pending'
              ? '连接中…'
              : '连接 Google'}
          </button>
        )}
        <button
          className="button button--ghost"
          type="button"
          disabled={retryAction.status === 'pending'}
          onClick={() => void retry()}
        >
          {retryAction.status === 'pending' ? '正在重试…' : '重试'}
        </button>
      </div>
      {action.message && (
        <p
          className={`action-feedback action-feedback--${action.status}`}
          role={action.status === 'error' ? 'alert' : 'status'}
        >
          {action.message}
        </p>
      )}
    </main>
  );
}
