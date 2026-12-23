// Album playback only needs the public composition and signed media.
// Loading the editor or its canvas renderer is not required to read a story.
import { sb } from './sb.js?v=ink261223f';
import { signUrls } from './ui.js?v=ink261223f';
import { slidesFor } from './story-timing.js?v=ink261223f';

export const readDesign = (id) => sb.rpc('album_story_design_get', { p_album: id });
export const readAudio = (id) => sb.rpc('narration_get', { p_album: id });

export async function publishedStory(d, all, signed) {
  const id = d.album.id;
  const [settings, audio] = await Promise.all([readDesign(id), d.has_narration ? readAudio(id) : null]);
  const narration = audio?.data;
  const [urls, narrationUrls] = await Promise.all([signed, narration?.path ? signUrls([narration.path]) : null]);
  if (narrationUrls) Object.assign(urls, narrationUrls);
  const author = settings.data?.username ? settings.data : d.author;
  const input = { media: all, galleries: d.galleries || [], narration, urls, mode: d.album.story_mode };
  const show = slidesFor(input);
  return { albumId: id, author, settings: settings.data, input, show, title: d.album.title };
}
