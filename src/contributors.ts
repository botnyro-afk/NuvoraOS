/**
 * People whose work is still in NuvoraOS. Credits are shown in the About tab of
 * every build - free and paid - and in the repository's NOTICE.md, because
 * several contributions are licensed on the condition that they stay visible.
 *
 * Keep this list in sync with docs/CONSENTS.md when a new consent is recorded.
 */
export interface Contributor {
  /** Name as the person asked to be credited. */
  name: string;
  /** GitHub profile, opened by tapping the row. */
  github: string;
  /** i18n key describing what the credit is for. */
  roleKey: string;
}

export const CONTRIBUTORS: Contributor[] = [
  {
    name: "Furkan",
    github: "https://github.com/fruyorsan",
    roleKey: "about.credits.role.furkan",
  },
  {
    name: "Halil İbrahim Eriş",
    github: "https://github.com/Halilibrahimeris",
    roleKey: "about.credits.role.halil",
  },
  {
    name: "William Salas",
    github: "https://github.com/wsalas19",
    roleKey: "about.credits.role.william",
  },
  {
    name: "Chirayu Patel",
    github: "https://github.com/chirayupatel9",
    roleKey: "about.credits.role.chirayu",
  },
  {
    name: "Kağan Güngör",
    github: "https://github.com/kagangungor",
    roleKey: "about.credits.role.kagan",
  },
  {
    name: "Hüseyin Özcan",
    github: "https://github.com/huseyinozcanasta",
    roleKey: "about.credits.role.huseyin",
  },
  {
    name: "Armone",
    github: "https://github.com/Armone0",
    roleKey: "about.credits.role.armone",
  },
  {
    name: "kua8",
    github: "https://github.com/kua8",
    roleKey: "about.credits.role.kua8",
  },
  {
    name: "Sehajveer Singh",
    github: "https://github.com/SehajveerSingh2005",
    roleKey: "about.credits.role.sehajveer",
  },
];
