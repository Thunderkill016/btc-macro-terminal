import { expect, it } from 'vitest';
import { parseFeedXml, convertThunderFeedBriefToCatalysts, passesStrictCatalystFilter } from '../services/newsFeed';

it.each(['Mỹ tấn công Iran', 'US strikes Iran', 'Airstrikes reported overnight',
  'Eo biển Hormuz bị phong tỏa', 'Earthquake halts oil exports', 'Banking crisis deepens'
])('detects indirect market risk in both feeds: %s', title => {
  const url = 'https://www.bbc.co.uk/news/articles/abc';
  const rss = parseFeedXml('<item><title>' + title + '</title><link>' + url + '</link></item>', 'BBC World');
  const bridge = convertThunderFeedBriefToCatalysts({items: [{ title, url, score: 1, detectedAt:new Date().toISOString() }]});
  for (const items of [rss, bridge]) {
    expect(items[0]).toMatchObject({ category: 'FED_MACRO', impactLevel: 'HIGH' });
  }
});

it.each(['Iran hosts cultural festival', 'Phim Mỹ tấn công Iran', 'Rail workers strike in London'])('rejects noise: %s', title => {
  expect(passesStrictCatalystFilter(title)).toBe(false);
});
