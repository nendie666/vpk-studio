import type { FileRow } from "./files";

export type Hero = { name: string; codes: string[]; aliases: string[] };
export type Bundle = { title: string; hero: string; files: FileRow[] };
export const groups = [
  ["vmdl_c", "Модели"], ["vtex_c", "Текстуры и иконки"], ["vpcf_c", "Эффекты"], ["vsnd_c", "Звуки"],
] as const;
const names = [
  ["pudge", "Пудж (Pudge)", "мясник пуджик"],
  ["nevermore shadow_fiend", "Shadow Fiend (СФ)", "сф sf невермор шф шэдоуфинд"],
  ["rattletrap clockwerk", "Клокверк (Clockwerk)", "клок clock"],
  ["invoker", "Инвокер (Invoker)", "инвок"],
  ["juggernaut jugger", "Джаггернаут (Juggernaut)", "джагер джаггер джагга jugg"],
  ["antimage anti_mage", "Анти-Маг (Anti-Mage)", "ам am"],
  ["phantom_assassin", "Фантомка (PA)", "па мортра mortred"],
  ["rubick", "Рубик (Rubick)"], ["earthshaker", "Шейкер (Earthshaker)", "шейк ершейкер es"],
  ["axe", "Акс (Axe)", "аксик"], ["sven", "Свен (Sven)"],
  ["crystal_maiden", "ЦМка (Crystal Maiden)", "цм cm кристалка"],
  ["zuus zeus", "Зевс (Zeus)"], ["lina", "Лина (Lina)"], ["lion", "Лион (Lion)", "лаион"],
  ["queenofpain queen_of_pain", "Квопа (QoP)", "квоп акаша"],
  ["void_spirit", "Войд Спирит (Void Spirit)", "войдспирит"],
  ["faceless_void", "Войд (Faceless Void)", "войд void фв"],
  ["legion_commander", "Легионка (LC)", "лк легион"],
  ["marci", "Марси (Marci)"], ["muerta", "Муэрта (Muerta)"],
  ["windrunner windranger", "Виндренджер (Windranger)", "вр wr винда"],
  ["skeleton_king wraith_king", "ВК (Wraith King)", "wk леорик"],
  ["obsidian_destroyer outworld_destroyer", "ОД (Outworld Destroyer)", "od"],
  ["furion natures_prophet", "Фурион (Nature’s Prophet)", "фура np"],
  ["magnataur magnus", "Магнус (Magnus)"], ["wisp io","Ио (Io)", "висп"],
  ["shredder timbersaw", "Тимбер (Timbersaw)", "тимберсоу"],
  ["life_stealer lifestealer", "Гуля (Lifestealer)", "найкс naix"],
  ["drow_ranger","Тракса (Drow Ranger)", "дровка drow"], ["sniper","Снайпер (Sniper)"],
  ["storm_spirit","Шторм (Storm Spirit)"], ["ember_spirit","Эмбер (Ember Spirit)"],
  ["earth_spirit","Земеля (Earth Spirit)"], ["monkey_king","Манки Кинг (Monkey King)", "мк mk"],
  ["tinker","Тинкер (Tinker)"], ["morphling","Морф (Morphling)"], ["slark","Сларк (Slark)"],
  ["phantom_lancer","Лансер (Phantom Lancer)", "пл pl"], ["terrorblade","Террорблейд (Terrorblade)", "тб tb"],
  ["spectre","Спектра (Spectre)"], ["viper","Вайпер (Viper)"], ["huskar","Хускар (Huskar)"],
  ["templar_assassin","Ланая (Templar Assassin)", "та ta темпларка"],
  ["enigma","Энигма (Enigma)"], ["tiny","Тини (Tiny)"], ["witch_doctor","Вич Доктор (Witch Doctor)", "вд wd"],
  ["mirana","Мирана (Mirana)", "потма"], ["necrolyte necrophos","Некрофос (Necrophos)", "некр"],
  ["abaddon","Абаддон (Abaddon)"], ["sand_king","Сэнд Кинг (Sand King)", "ск sk"],
  ["vengefulspirit vengeful_spirit","Венга (Vengeful Spirit)"], ["spirit_breaker","Бара (Spirit Breaker)", "баратом"],
  ["centaur centaur_warrunner","Кентавр (Centaur Warrunner)"], ["bloodseeker","Сикер (Bloodseeker)"],
  ["bristleback","Бристлбэк (Bristleback)", "брист бб"], ["bounty_hunter","Баунти (Bounty Hunter)", "бх bh"],
  ["treant treant_protector","Трент (Treant Protector)"], ["dazzle","Даззл (Dazzle)"],
  ["kunkka","Кунка (Kunkka)"], ["jakiro","Джакиро (Jakiro)"], ["disruptor","Дизраптор (Disruptor)"],
  ["ursa","Урса (Ursa)"], ["lich","Лич (Lich)"], ["alchemist","Алхимик (Alchemist)"],
  ["ogre_magi","Огр (Ogre Magi)"], ["dawnbreaker","Донбрейкер (Dawnbreaker)"],
  ["dark_willow","Фея (Dark Willow)"], ["puck","Пак (Puck)"], ["ringmaster","Рингмастер (Ringmaster)"],
];
const normalize = (s: string) => s.toLowerCase().replace(/[\s_()’'-]/g, "");
function hero([codes, name, extra = ""]: string[]): Hero {
  const aliases = [...codes.split(" "), ...name.replace(")", "").split(" ("), ...extra.split(" ")];
  return { codes: codes.split(" "), name, aliases: aliases.filter(Boolean).map(normalize) };
}
const known = names.map(hero);
const byAlias = new Map(known.flatMap(h => h.aliases.map(a => [a,h] as const)));
const pretty = (key: string) => key.split("_").filter(Boolean).map(s => s[0].toUpperCase()+s.slice(1)).join(" ");

export function roster(folders: string[]) {
  const all = new Map<string, Hero>();
  for (const key of folders) {
    const h = byAlias.get(normalize(key)) ?? hero([key,pretty(key)]);
    all.set(h.codes[0],h);
  }
  return [...all.values()].sort((a,b) => a.name.localeCompare(b.name, "ru"));
}

export function parseQuery(text: string) {
  const words = text.trim().split(/\s+/);
  for (let i=0; i<words.length; i++) {
    for (let n=Math.min(3,words.length-i); n>0; n--) {
      const match = byAlias.get(normalize(words.slice(i,i+n).join(" ")));
      if (match) {
        words.splice(i,n);
        return { hero:match, rest:words.join(" ") };
      }
    }
  }
  return { hero:undefined, rest:text };
}

const skills: Record<string, string[][]> = {
  pudge: [["Meat Hook (Хук)", "meathook", "hook"], ["Rot (Гниение)","rot"], ["Dismember (Ульт)","dismember"], ["Flesh Heap","fleshheap"]],
  nevermore: [["Requiem of Souls (Реквием)", "requiem"], ["Shadowraze (Койлы)", "shadowraze","raze"], ["Necromastery","necromastery"], ["Presence of the Dark Lord","presence"]],
  invoker: [["Sun Strike (Санстрайк)","sunstrike"],["Chaos Meteor (Метеор)","chaosmeteor","meteor"],["Tornado","tornado"],["Cold Snap","coldsnap"],["Deafening Blast","deafeningblast"]],
  juggernaut: [["Blade Fury (Крутилка)","bladefury"],["Omnislash","omnislash","omni"],["Healing Ward","healingward"]],
  rattletrap: [["Hookshot","hookshot"],["Power Cogs","powercogs","cogs"],["Rocket Flare","rocketflare"],["Battery Assault","battery"]],
  earthshaker: [["Echo Slam","echoslam"],["Fissure","fissure"],["Enchant Totem","totem","enchanttotem"]],
  phantom_assassin: [["Stifling Dagger","stiflingdagger","dagger"],["Phantom Strike","phantomstrike"],["Coup de Grace","coupdegrace","crit"]],
  axe: [["Berserker’s Call","berserkerscall","call"],["Culling Blade","cullingblade"],["Counter Helix","counterhelix","helix"]],
  faceless_void: [["Chronosphere (Купол)","chronosphere","chrono"],["Time Walk","timewalk"]],
  antimage: [["Mana Void","manavoid"],["Mana Break","manabreak"],["Blink","blink"]],
};

export function matchesHero(h: Hero, text: string) {
  const q = normalize(text);
  return h.aliases.some(a => a.includes(q)) || skills[h.codes[0]]?.some(row => row.some(s => normalize(s).includes(q)));
}

export function makeBundles(h: Hero, files: FileRow[]): Bundle[] {
  const short = h.name.split(" (")[0];
  const full = {hero:h.name, title:h.name+" — Полный набор", files};
  const sets = new Map<string,FileRow[]>();
  const stem = (file: FileRow) => {
    const name = file.path.toLowerCase().split("/").pop()!.split(".")[0].replace(/_png$/, "");
    const code = h.codes.find(c => name.startsWith(c+"_"));
    return code ? name.slice(code.length+1) : name;
  };
  const icons = files.filter(f => /spellicons|abilities/.test(f.path) && f.path.endsWith(".vtex_c"))
    .map(stem).filter(Boolean).sort((a,b) => b.length-a.length);
  for (const file of files) {
    const base=stem(file);
    const key=normalize(base);
    const named=skills[h.codes[0]]?.find(([, ...prefixes]) => prefixes.some(p => key.startsWith(p)));
    const icon=icons.find(i => key.startsWith(normalize(i)));
    const skill=named?.[0] ?? (icon ? pretty(icon) : file.path.endsWith(".vpcf_c") ? pretty(base.split("_")[0]) : "");
    if (!skill) continue;
    if (!sets.has(skill)) sets.set(skill,[]);
    sets.get(skill)!.push(file);
  }
  return [full,...[...sets].filter(([,rows]) => rows.some(f => f.path.endsWith(".vpcf_c") || f.path.includes("spellicons")))
    .sort(([a],[b]) => a.localeCompare(b)).map(([skill,rows]) => ({hero:h.name,title:short+" — "+skill,files:rows}))];
}
