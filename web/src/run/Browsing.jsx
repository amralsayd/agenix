import { Icon } from '../lib/icons.jsx';

/** What an agent sees and does while it browses by itself. The picture lives only here and is never saved with the run. */
export function Browsing({ view, onStop }) {
  const { step, max, url, title, shot, width, height, doing, why, box, thinking } = view;
  // A thing below the fold is scrolled to when it is used, so it has no place on this picture.
  const inside = box && box[1] >= 0 && box[1] < height && box[0] + box[2] > 0 && box[0] < width;
  const share = (n, of) => `${(n / of) * 100}%`;
  return (
    <section className="browsing stack tight" aria-label="التصفح المباشر">
      <div className="with-button">
        <strong><Icon name="globe" /> يتصفح الآن</strong>
        <span className="muted">{`الخطوة ${step} من ${max} كحد أقصى`}</span>
        <button type="button" className="btn small end" onClick={onStop}><Icon name="stop" /> إيقاف التصفح</button>
      </div>
      <progress max={max} value={step} aria-label="خطوات التصفح" />
      <bdi className="address" dir="ltr" title={url}>{url}</bdi>
      <div className="screen" dir="ltr">
        {shot && <img src={`data:image/jpeg;base64,${shot}`} alt={title || url} width={width} height={height} />}
        {inside && <span className="mark" style={{ left: share(box[0], width), top: share(box[1], height), width: share(box[2], width), height: share(box[3], height) }} />}
      </div>
      <p className="now" role="status"><strong dir="auto">{thinking && <><Icon name="spinner" spin /> </>}{doing}</strong>{why && <small className="muted" dir="auto">{why}</small>}</p>
    </section>
  );
}
