import { Kbd } from "./StartScreen";

const GROUPS = [
  ["Проект", [["Создать мод", "Ctrl+N"], ["Открыть папку мода", "Ctrl+O"], ["Собрать мод", "Ctrl+B"]]],
  ["Навигация", [["Быстрый поиск", "Ctrl+P"], ["Закрыть вкладку", "Ctrl+W"], ["Свернуть панель", "Ctrl+\\"]]],
  ["Текст", [["Сохранить", "Ctrl+S"], ["Найти в файле", "Ctrl+F"], ["Отменить", "Ctrl+Z"]]],
  ["Пиксельный редактор", [["Двигать холст", "Пробел"], ["Отменить мазок", "Ctrl+Z"]]],
] as const;

export default function HotkeysPanel() {
  return (
    <div className="h-full overflow-y-auto px-3 py-2">
      {GROUPS.map(([title, keys]) => (
        <section key={title} className="mb-4">
          <h2 className="mb-1 font-medium">{title}</h2>
          <dl>
            {keys.map(([label, key]) => (
              <div key={label} className="flex items-center justify-between gap-2 py-1">
                <dt className="text-muted">{label}</dt>
                <dd><Kbd>{key}</Kbd></dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
