const NETWORK_META = {
  'suppression.peopleconnect.us': {
    id: 'peopleconnect',
    name: 'PeopleConnect',
    note: 'One suppression login covers Intelius, TruthFinder, Instant Checkmate, AnyWho, ZabaSearch, and sibling brands.',
  },
  'beenverified.com': {
    id: 'beenverified',
    name: 'BeenVerified Network',
    note: 'Shared opt-out portal covers BeenVerified, PeopleLooker, PeopleSmart, and property/email indexes.',
  },
  'spokeo.com': {
    id: 'spokeo',
    name: 'Spokeo Network',
    note: 'Single suppression workflow covers Spokeo listings, API records, and FreePeopleDirectory.',
  },
  'privacyrequest.zoominfo.com': {
    id: 'zoominfo',
    name: 'ZoomInfo Network',
    note: 'Central removal request covers ZoomInfo, DiscoverOrg, and Datanyze profiles.',
  },
  'consumer.risk.lexisnexis.com': {
    id: 'lexisnexis',
    name: 'LexisNexis Risk',
    note: 'Shared consumer opt-out/suppression portal covers LexisNexis, Accurint, and Telematics OnDemand.',
  },
  'experian.com': {
    id: 'experian',
    name: 'Experian',
    note: 'Parent domain spans Experian credit freeze, Experian Health, and Experian Boost.',
  },
  'whitepages.com': {
    id: 'whitepages',
    name: 'Whitepages Network',
    note: 'Suppressing Whitepages covers Whitepages and 411.com.',
  },
  'mylife.com': {
    id: 'mylife',
    name: 'MyLife Network',
    note: 'Shared privacy request covers MyLife and sibling Wink listings.',
  },
  'acxiom.com': {
    id: 'acxiom',
    name: 'Acxiom',
    note: 'Central Acxiom opt-out covers US and EU marketing records.',
  },
  'privacy.peoplefinders.com': {
    id: 'peoplefinders',
    name: 'PeopleFinders Network',
    note: 'Unified suppression portal covers PeopleFinders and PeopleFinder.',
  },
  'equifax.com': {
    id: 'equifax',
    name: 'Equifax',
    note: 'Parent domain spans Equifax consumer credit and Kount fraud services.',
  },
  'transunion.com': {
    id: 'transunion',
    name: 'TransUnion',
    note: 'Parent domain spans TransUnion credit freezes and TLOxp.',
  },
  'atdata.com': {
    id: 'atdata',
    name: 'AtData',
    note: 'Shared privacy portal covers AtData and legacy TowerData.',
  },
  'thomsonreuters.com': {
    id: 'thomsonreuters',
    name: 'Thomson Reuters',
    note: 'Shared privacy statement covers Thomson Reuters and Westlaw.',
  },
  'ownerly.com': {
    id: 'ownerly',
    name: 'Ownerly',
    note: 'Shared opt-out search covers Ownerly person and property records.',
  },
  'salesforce.com': {
    id: 'salesforce',
    name: 'Salesforce',
    note: 'Shared privacy request covers Data Studio and legacy Jigsaw/Data.com.',
  },
  'twilio.com': {
    id: 'twilio',
    name: 'Twilio',
    note: 'Shared legal privacy center covers Segment and Twilio Lookup.',
  },
  '6sense.com': {
    id: 'sixsense',
    name: '6sense',
    note: 'Shared opt-out covers 6sense and Slintel B2B records.',
  },
  'mx.com': {
    id: 'mx',
    name: 'MX',
    note: 'Parent domain covers MX financial aggregation and health listings.',
  },
  'donotcall.gov': {
    id: 'donotcall',
    name: 'National Do Not Call',
    note: 'Federal registry suppressing telemarketing calls across registered phone numbers.',
  },
  'abstractapi.com': {
    id: 'abstractapi',
    name: 'AbstractAPI',
    note: 'Shared privacy portal covers email and phone lookup endpoints.',
  },
  'amazon.com': {
    id: 'amazon',
    name: 'Amazon Advertising',
    note: 'Shared ad preference controls cover Amazon marketing and ad targeting.',
  },
  'intuit.com': {
    id: 'intuit',
    name: 'Intuit',
    note: 'Shared privacy statement covers Intuit and Credit Karma.',
  },
};

function normalizeHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function buildParentNetworks(brokers) {
  const byHost = new Map();
  for (const row of brokers) {
    const id = row[0];
    const url = row[4];
    const host = normalizeHost(url);
    if (!host) continue;
    const entry = byHost.get(host) || { portalUrl: url, brokerIds: [] };
    entry.brokerIds.push(id);
    byHost.set(host, entry);
  }

  const pairs = [...byHost.entries()]
    .filter(([, entry]) => entry.brokerIds.length >= 2)
    .sort((a, b) => b[1].brokerIds.length - a[1].brokerIds.length);

  const networks = {};
  for (const [domain, entry] of pairs) {
    const meta = NETWORK_META[domain] || {
      id: domain.replace(/[^a-z0-9]+/g, '_').slice(0, 48),
      name: domain,
      note: `Shared suppression domain covering ${entry.brokerIds.length} listed brokers.`,
    };
    networks[domain] = {
      id: meta.id,
      name: meta.name,
      domain,
      portalUrl: entry.portalUrl,
      note: meta.note,
      brokerIds: entry.brokerIds,
      count: entry.brokerIds.length,
    };
  }
  return networks;
}
