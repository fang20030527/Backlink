const destinations = ['运行', '审核', '项目', '设置'] as const;

export function App() {
  return (
    <main>
      <h1>外链流水线</h1>
      <nav aria-label="主导航">
        {destinations.map((label) => (
          <button key={label} type="button">
            {label}
          </button>
        ))}
      </nav>
    </main>
  );
}
