import { Kbd } from "./StartScreen";

const GROUPS = [
  ["Проект", [["Создать мод", "Ctrl+N"], ["Открыть папку мода", "Ctrl+O"], ["Собрать мод", "Ctrl+B"]]],
  ["Навигация", [["Настройки", "Ctrl+,"], ["Быстрый поиск", "Ctrl+P"], ["Ресурсы игры", "Ctrl+E"], ["Закрыть вкладку", "Ctrl+W"], ["Свернуть панель", "Ctrl+\\"]]],
  ["Текст", [["Сохранить", "Ctrl+S"], ["Найти в файле", "Ctrl+F"], ["Отменить", "Ctrl+Z"]]],
  ["Пиксельный редактор", [["Двигать холст", "Пробел"], ["Масштаб", "Колесо мыши"], ["Сетка пикселей", "G"], ["Сравнить с оригиналом", "Удерживать B"], ["Отменить", "Ctrl+Z"], ["Сохранить текстуру", "Ctrl+S"]]],
] as const;

export default function HotkeysPanel() {
  return (
    <div className="grid grid-cols-2 gap-4 pt-3 text-xs">
      {GROUPS.map(([title, keys]) => (
        <section key={title} className="mb-1">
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
