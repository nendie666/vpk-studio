import { AudioLines, Sword, Type, UserRound } from "lucide-react";

export const templates = [
  { title: "Заменить иконку героя", Icon: UserRound, folder: "panorama/images/heroes/", filter: ".vtex_c", hint: "Введите имя героя, например axe" },
  { title: "Заменить иконку предмета", Icon: Sword, folder: "panorama/images/items/", filter: ".vtex_c", hint: "Введите предмет, например blink" },
  { title: "Изменить текст в Доте", Icon: Type, folder: "resource/localization/", filter: ".txt", hint: "Введите язык, например russian" },
  { title: "Поставить свой звук", Icon: AudioLines, folder: "sounds/", filter: ".vsnd_c", hint: "Введите имя звука или героя" },
] as const;
export type Template = typeof templates[number];
