export function BuildMismatchRecovery({
  backgroundBuildId,
  reload,
}: {
  backgroundBuildId: string;
  reload(): void;
}) {
  return (
    <main className="panel-shell error-state">
      <span className="empty-mark">!</span>
      <h1>插件后台仍是旧构建</h1>
      <p>
        当前后台构建 {backgroundBuildId || '未知'} 与侧栏不一致。
        重新加载后才能创建新的采集任务。
      </p>
      <div className="error-actions">
        <button
          className="button button--primary"
          type="button"
          onClick={reload}
        >
          重新加载插件
        </button>
      </div>
    </main>
  );
}
