// Keep the legacy collections as the record store. Top-level ordering uses stable IDs.
window.SSGGuideOrder = (() => {
  function entries(guide) {
    const legacy = [
      ...(guide.sections || []).map(record => ({kind: 'section', record})),
      ...(guide.standaloneItems || []).map(record => ({kind: 'item', record}))
    ];
    const key = ({kind, record}) => kind + ':' + record.id;
    const remaining = new Map(legacy.map(entry => [key(entry), entry]));
    const ordered = [];
    for (const id of Array.isArray(guide.entryOrder) ? guide.entryOrder : []) {
      const entry = remaining.get(id);
      if (entry) ordered.push(entry);
      remaining.delete(id);
    }
    return [...ordered, ...remaining.values()];
  }

  function roman(number) {
    let value = '';
    for (const [digit, symbol] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']]) {
      while (number >= digit) {
        value += symbol;
        number -= digit;
      }
    }
    return value;
  }

  function sections(guide) {
    let index = 0;
    return entries(guide).map(({kind, record}) => {
      if (kind === 'item') return {id: record.id, itemOnly: true, items: [record]};
      return {...record, sectionIndex: index++};
    });
  }

  function sectionTitle(section) {
    if (section.number == null && /^[IVXLCDM]+\.\s/i.test(section.title || '')) return section.title;
    const number = section.number ?? roman(section.sectionIndex + 1);
    return [number ? number + '.' : '', section.title].filter(Boolean).join(' ');
  }

  function itemTitle(item, index) {
    const number = item.number ?? index + 1;
    return [number === '' ? '' : '#' + number, item.title].filter(Boolean).join(' ');
  }

  function renumber(guide) {
    if (guide.autoNumber === false) return;
    let section = 0;
    let item = 0;
    for (const entry of entries(guide)) {
      if (entry.kind === 'section') {
        section++;
        if (!entry.record.manualNumber) entry.record.number = roman(section);
      }
      for (const record of entry.kind === 'section' ? entry.record.items || [] : [entry.record]) {
        item++;
        if (!record.manualNumber) record.number = String(item);
      }
    }
  }

  return {entries, sections, sectionTitle, itemTitle, renumber, roman};
})();
