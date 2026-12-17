'use client';

import {useState, type FormEvent} from 'react';

type Photo = {id: string; name: string};

type Props<T extends Photo> = {
  model: string;
  serial: string;
  photos: T[];
  busy: boolean;
  saveDetails: (model: string, serial: string, onError: (message: string) => void) => Promise<boolean>;
  upload: (file: File, onError: (message: string) => void) => Promise<boolean>;
  remove: (photo: T) => void;
};

export default function DataPlate<T extends Photo>({model, serial, photos, busy, saveDetails, upload, remove}: Props<T>) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setMessage('');
    setError('');
    if (await saveDetails(String(fields.get('model') ?? ''), String(fields.get('serial') ?? ''), setError)) {
      setMessage('Data plate details saved.');
    }
  }

  return <section className="project-document-card">
    <h3>Data Plate</h3>
    <label style={{display: 'grid', gap: 6}}>
      Data plate picture
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        setMessage('');
        setError('');
        if (await upload(file, setError)) setMessage('Data plate picture saved.');
      }}/>
    </label>
    {photos.map(photo => {
      const url = '/api/pm/file?id=' + encodeURIComponent(photo.id);
      return <div key={photo.id} style={{display: 'grid', gap: 8, marginTop: 12}}>
        <a href={url} target="_blank" rel="noopener noreferrer">
          <img src={url} alt={photo.name} loading="lazy" style={{display: 'block', maxWidth: '100%', maxHeight: 220, objectFit: 'contain'}}/>
        </a>
        <button type="button" disabled={busy} onClick={() => remove(photo)}>Remove picture</button>
      </div>;
    })}
    <form key={JSON.stringify([model, serial])} onSubmit={submit} style={{display: 'grid', gap: 10, marginTop: 12}}>
      <label style={{display: 'grid', gap: 6}}>Model<input name="model" defaultValue={model} maxLength={200} disabled={busy}/></label>
      <label style={{display: 'grid', gap: 6}}>Serial Number<input name="serial" defaultValue={serial} maxLength={200} disabled={busy}/></label>
      <button type="submit" disabled={busy}>Save data plate details</button>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
