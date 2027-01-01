// The site renders common characters with two different private-use web fonts.
// These are transcriptions of the visible glyphs from U+E3E8 onward. A dot
// marks an unassigned code point. No font files are needed by the runner.
const reader =
  'D在主特家军然表场4要只v和·6别还g现' +
  '儿岁··此象月3出战工相o男直失世F都平' +
  '文什VO将真T那当·会立些u是十张学气大' +
  '爱两命全后东性通被1它乐接而感车山公了常' +
  '以何可话先pi叫轻M士w着变尔快l个说少' +
  '色里安花远7难师放t报认面道S·克地度I' +
  '好机U民写把万同水新没书电吃像斯5为y白' +
  '几日教看但第加候作上拉住有法r事应位利你' +
  '声身国问马女他Y比父xAHNsX边美对所' +
  '金活回意到z从j知又内因点Q三定8Rb正' +
  '或夫向德听更·得告并本q过记L让打f人就' +
  '者去原满体做经K走如孩cG给使物·最笑部' +
  '·员等受k行一条果动光门头见往自解成处天' +
  '能于名其发总母的死手入路进心来h时力多开' +
  '已许d至由很界n小与Z想代么分生口再妈望' +
  '次西风种带J·实情才这·E我神格长觉间年' +
  '眼无不亲关结0友信下却重己老2音字m呢明' +
  '之前高PB目太e9起稜她也W用方子英每理' +
  '便四数期中C外样a海们任'

const library =
  '体y十现快便话却月物水的放知爱万·表风理' +
  'O老也p常克平几最主她s将法情o光a我呢' +
  'J员太每望受教w利军已U人如变得要少斯门' +
  '电m男没AK国时中走么何口小向问轻Td神' +
  '下间车fG度D又大面远就写j给通起实E·' +
  '它去S到道数吃们加P是无把事西多界·发新' +
  '外活解孩只作前Y尔经·u心告父等Q民全这' +
  '9果安·i母8r说任先和地C张战场g像c' +
  'q你使·样总目x性处音头·应乐关能花l当' +
  '名手4重字声力友然生代内里本回真入师象·' +
  '0点R亲V种动英命ZhX做特边高有B为期' +
  '自年马认出接至H正方感所明者稜F住学还分' +
  '意更其n但比觉以由死家让失士L2I金叫身' +
  '报听W再原山海白很见5直位第工个开岁好用' +
  '都于可同3次四·日信与女笑满并部什不从或' +
  '机此·了记三e些bN夫会才儿眼两美被一公' +
  '来立z长对己看k许因相色后往打结格过世气' +
  '7子条在书之定v拉成进带着东上想天他妈1' +
  '文而路那别德6Mt行候难'

export function text(value: unknown, font: 'reader' | 'library' = 'reader') {
  if (typeof value !== 'string') return ''
  const alphabet = font === 'library' ? library : reader
  return value.replace(/[\ue000-\uf8ff]/g, symbol => {
    const glyph = alphabet[symbol.charCodeAt(0) - 0xe3e8]
    if (!glyph || glyph === '·') throw Error('Fanqie returned an unrecognized text character. Check the site font.')
    return glyph
  }).trim()
}
