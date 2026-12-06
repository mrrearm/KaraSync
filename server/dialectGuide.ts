export interface DialectProfile {
  id: string;
  label: string;
  searchKeywords: string;
  orthographyRules: string;
}

export const DIALECT_PROFILES: Record<string, DialectProfile> = {
  auto: {
    id: 'auto',
    label: 'Rilevamento automatico (Italiano / Dialetti / Lingue)',
    searchKeywords:
      'testo ufficiale originale dialetto italiano lyrics ortografia autentica',
    orthographyRules: [
      'Riconosci automaticamente la lingua o il dialetto regionale italiano effettivamente cantato (es. napoletano, siciliano, romano, veneto, lombardo, pugliese, calabrese, sardo, ligure, piemontese, o lingue straniere).',
      'NON italianizzare mai le parole dialettali: mantieni la grafia autentica del dialetto con elisioni, aferesi, apostrofi e raddoppiamenti fonosintattici corretti (es. napoletano: "\'o", "\'a", "\'e", "nun", "cchiù", "pecché", "n\'ata", "comm\'a"; siciliano: "bedda", "picciotti", "ca", "un", "chiù", "stidda"; romano: "er", "’na", "nun", "annà", "fà", "pijà").',
    ].join('\n'),
  },
  napoletano: {
    id: 'napoletano',
    label: 'Napoletano / Campano',
    searchKeywords:
      'testo canzone napoletana ortografia napoletana dizionario napoletano lyrics',
    orthographyRules: [
      'Dialetto NAPOLETANO / CAMPANO — applica rigorosamente l’ortografia napoletana tradizionale (norme Russo / De Blasi):',
      '- Articoli con aferesi e apostrofo obbligatorio: \'o (il/lo), \'a (la), \'e (i/gli/le), \'nu / \'na (un/una), n\'ata / n\'atu (un\'altra/un altro).',
      '- Forme autentiche: nun (non), cchiù (più), pecché (perché), accussì (così), aro\' / arò (dove), mo\' / mo (adesso), comm\'a (come), sulo (solo), core (cuore), mare, cielo, guaglione, guagliona, scetate, tutt\'e, dint\'a / int\'a (dentro), ncopp\'a (sopra), sott\'a (sotto), cu\' / cu (con), pe\' (per), sta (questa), chistu / chillo / chella.',
      '- Vocali indistinte finali (schwa) rese con la vocale etimologica corretta (es. "ammore", "sole", "nuttata", "voglio", "saccio", "m\'he miso", "te voglio bene assaje").',
      '- Mantieni i raddoppiamenti consonantici reali del napoletano (es. "ammore", "femmena", "cchiù", "accussì", "addò", "chillu", "tt\'", "vattenne").',
      '- NON trasformare mai in italiano standard (es. NON scrivere "il cuore" se canta "\'o core", NON scrivere "non" se canta "nun").',
    ].join('\n'),
  },
  siciliano: {
    id: 'siciliano',
    label: 'Siciliano',
    searchKeywords:
      'testo canzone siciliana ortografia siciliana vocabolario siciliano lyrics',
    orthographyRules: [
      'Dialetto SICILIANO — applica l’ortografia siciliana autentica:',
      '- Vocalismo siciliano a 5 vocali toniche e 3 atone (i, u, a): "beddu/bedda", "amuri", "cori", "suli", "mari", "celu", "stidda", "picciottu", "picciotta", "cantu", "voci/vuci", "dici", "fari", "stari", "viniri".',
      '- Articoli e contrazioni: lu / \'u, la / \'a, li / \'i, un / \'n, \'na, ddu / dda / ddi (quello/a/i), stu / sta / sti.',
      '- Forme tipiche: un / nun (non), chiù (più), picchì (perché), accussì (così), unn\'è / unni (dove), ora, comu (come), tuttu, nenti (niente), sacciu (so), vogghiu (voglio), figghiu/figghia, megghiu, specchiu, occhiu.',
      '- Raddoppiamento della "d" cacuminale ("dd": bedda, stidda, cavaddu, iddu/idda, ddu).',
      '- NON convertire mai in italiano standard.',
    ].join('\n'),
  },
  romano: {
    id: 'romano',
    label: 'Romano / Laziale',
    searchKeywords:
      'testo canzone romanesca dialetto romano ortografia romanesco lyrics',
    orthographyRules: [
      'Dialetto ROMANO / ROMANESCO — applica la grafia autentica del romanesco:',
      '- Articoli e preposizioni: er (il), \'na (una), \'n (un), li / \'i, der (del), ar (al), ner (nel), sur (sul), cor (col), pe\' (per), dar (dal).',
      '- Rotacismo di "l" preconsonantica ("er sole", "arto", "cörpo", "sordi", "vorta", "artro") e assimilazione "nd" -> "nn" ("quanno", "monno", "annà", "mannà"), "mb" -> "mm" ("giammai", "gamma", "piommo").',
      '- Apocopi verbali all’infinito con accento: "fà", "dì", "stà", "annà", "pijà", "magnà", "sentì", "vedè", "sapè".',
      '- Forme autentiche: "nun" (non), "mo" (adesso), "che te devo dì", "fijo/fija", "mejo", "core", "Roma", "sora", "bello mio", "ce sto", "se vedemo".',
    ].join('\n'),
  },
  veneto: {
    id: 'veneto',
    label: 'Veneto',
    searchKeywords:
      'testo canzone veneta dialetto veneto dizionario veneto lyrics',
    orthographyRules: [
      'Lingua/Dialetto VENETO — applica la grafia veneta autentica:',
      '- Pronomi clitici soggetto obbligatori: "el / \'l", "la", "i", "le", "ti te", "mi go", "lu el ga".',
      '- Scempiamento delle consonanti doppie ("bela", "tuto", "note", "casa", "fame", "soto", "dopo", "sempre") e lenizione ("sior", "fia", "fradeo", "scola", "cossa").',
      '- Forme tipiche: "no" (non), "più / pì", "parché", "cusì", "indove / dove", "adesso / deso", "xe" (è/sono), "go / ga / ghe" (ho/ha/ci), "vardar", "tor", "nar / ndar", "gnente", "vecio", "tosa", "toso".',
    ].join('\n'),
  },
  lombardo: {
    id: 'lombardo',
    label: 'Lombardo / Milanese',
    searchKeywords:
      'testo canzone milanese dialetto lombardo ortografia milanese lyrics',
    orthographyRules: [
      'Dialetto LOMBARDO / MILANESE — applica la grafia autentica lombarda:',
      '- Vocali turbate e caduta vocali finali: "cör / coeur" (cuore), "nöcc / noeucc" (notte), "föra / foeura" (fuori), "sü / su", "lü / lu", "mì", "tì", "nüm", "vialter", "lur".',
      '- Forme tipiche: "l\'è" (è), "gh\'è" (c\'è), "el / al" (il), "la", "i", "minga" (mica/non), "nagott / nient" (niente), "inscì" (così), "adess" (adesso), "semper", "tütt", "vörì", "savè", "andà", "fà", "dà", "Milan".',
    ].join('\n'),
  },
  pugliese: {
    id: 'pugliese',
    label: 'Pugliese / Salentino',
    searchKeywords:
      'testo canzone pugliese salentino barese ortografia dialetto pugliese lyrics',
    orthographyRules: [
      'Dialetto PUGLIESE (Barese / Foggiano / Tarantino) o SALENTINO:',
      '- Distingui tra pugliese centro-settentrionale ("u", "la", "l\'", "non / nan", "cchiù", "ce" = cosa/se, "mò", "mbà", "uagnò", "trimone", "core", "mare") e salentino ("lu", "la", "li", "cu", "nu", "cchiù", "crai", "moi", "beddhra", "sule", "mare", "ientu", "pizzica", "core meu").',
      '- Mantieni le doppie retroflesse salentine ("ddh" / "ddhr") e le riduzioni vocaliche baresi senza italianizzarle.',
    ].join('\n'),
  },
  calabrese: {
    id: 'calabrese',
    label: 'Calabrese',
    searchKeywords:
      'testo canzone calabrese dialetto calabrese vocabolario calabrese lyrics',
    orthographyRules: [
      'Dialetto CALABRESE — applica la grafia autentica calabrese:',
      '- Vocalismo calabrese ("cori/core", "amuri", "suli", "mari", "terra", "vientu", "notte/notti", "occhi", "figghiu/figliu", "beddu/bedda", "chistu", "chiddu").',
      '- Forme tipiche: "u / lu", "a / la", "i / li", "nun / un", "cchiù / chiù", "pecchì / picchì", "mo", "comu", "duva / dundi", "mu / mi / pemmu" (per/che), "nenti", "tutto/tuttu".',
    ].join('\n'),
  },
  sardo: {
    id: 'sardo',
    label: 'Sardo',
    searchKeywords:
      'testo canzone sarda lingua sarda campidanese logudorese lyrics',
    orthographyRules: [
      'Lingua SARDA (Logudorese / Campidanese) — applica la grafia autentica sarda:',
      '- Articoli tipici: "su", "sa", "sos / is", "sas / is", "unu", "una".',
      '- Forme tipiche: "deo / deu" (io), "tue / tui" (tu), "nois / nosu", "coro / coru", "amore / amori", "bidda", "terra", "mare / mari", "sole / soli", "notte / notti", "bene / beni", "pro / po", "chi", "ca", "no", "semper / sempri", "tottu".',
    ].join('\n'),
  },
  italiano: {
    id: 'italiano',
    label: 'Italiano',
    searchKeywords: 'testo ufficiale canzone italiana lyrics',
    orthographyRules:
      'Lingua ITALIANA standard: rispetta accenti gravi/acuti ("perché", "più", "è", "così", "città", "però"), apostrofi ed elisioni naturali del cantato.',
  },
  inglese: {
    id: 'inglese',
    label: 'English',
    searchKeywords: 'official song lyrics genius musixmatch',
    orthographyRules:
      'English lyrics: preserve authentic contractions ("gonna", "wanna", "ain\'t", "don\'t", "I\'m", "cause") and exact official English spelling.',
  },
  spagnolo: {
    id: 'spagnolo',
    label: 'Español',
    searchKeywords: 'letra oficial canción española latina lyrics',
    orthographyRules:
      'Español: conserva tildes, signos y modismos regionales/latinos auténticos ("pa\'", "na\'", "corazón", "más") sin alterar la letra original.',
  },
};

export function getDialectProfile(dialectId?: string): DialectProfile {
  if (!dialectId) return DIALECT_PROFILES.auto;
  const key = dialectId.trim().toLowerCase();
  return DIALECT_PROFILES[key] ?? DIALECT_PROFILES.auto;
}
