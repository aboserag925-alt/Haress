"""Build verified local delivery PDFs from the institutional source manifest.
Run: python3 scripts/prepare-pdf-books.py. Requires PyMuPDF and pikepdf. No upload/deploy.
"""
import io,json,pathlib,hashlib,fitz,pikepdf,shutil,urllib.request
cache=pathlib.Path('/tmp/haress-pdf-originals');cache.mkdir(exist_ok=True)
root=pathlib.Path(__file__).resolve().parents[2];m=json.load(open(root/'content/pdf-source-manifest.json')); out=root/'app/books';out.mkdir(exist_ok=True)
catalog_path=root/'app/books.json'
editorial={entry['id']:entry for entry in json.loads(catalog_path.read_text())}
if set(editorial) != {entry['id'] for entry in m['entries']}:
 raise ValueError('the PDF source and editorial catalogs must have exactly the same book IDs')
def pack(data):
 # Put page dictionaries into compressed object streams so they sit together at the end of the file.
 # Without this, pdf.js must read every page dictionary (one per page image) just to open a part,
 # which downloads most of a ~10 MB file before page 1 shows. Page images are copied untouched.
 out=io.BytesIO()
 with pikepdf.open(io.BytesIO(data)) as pdf:pdf.save(out,object_stream_mode=pikepdf.ObjectStreamMode.generate,compress_streams=False,recompress_flate=False)
 return out.getvalue()
books=[]
for e in m['entries']:
 original=cache/(e['id']+'.pdf')
 if not original.exists():urllib.request.urlretrieve(e['pdf_lo'],original)
 assert hashlib.sha256(original.read_bytes()).hexdigest()==e['lo_sha256'],e['id']
 doc=fitz.open(original);assert len(doc)==e['lo_pages']; parts=[]; start=0; index=1
 while start<len(doc):
  # Keep full original page images without rasterisation/recompression, under20MB assets limit.
  end=min(start+70,len(doc))
  while True:
   sub=fitz.open();sub.insert_pdf(doc,from_page=start,to_page=end-1);data=pack(sub.tobytes(garbage=4,deflate=True));sub.close()
   if len(data)<20*1024*1024:break
   end=start+max(1,(end-start)//2)
  name=e['id']+'-part-'+str(index)+'.pdf';(out/name).write_bytes(data);parts.append({'file':'/books/'+name,'start':start+1,'end':end,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()});start=end;index+=1
 book=editorial[e['id']]
 if book['source'] != e['aco_page'] or book['originalSha256'] != e['lo_sha256'] or book['pages'] != len(doc):
  raise ValueError(f"PDF source differs from the editorial catalog: {e['id']}")
 books.append({**book,'parts':parts})
 print(e['id'],len(doc),len(parts),sum(x['bytes'] for x in parts),flush=True)
 doc.close()
catalog_path.write_text(json.dumps(books,ensure_ascii=False,indent=2)+'\n')
