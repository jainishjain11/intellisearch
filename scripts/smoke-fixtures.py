import base64
import io
import json

from docx import Document


def fact_pdf():
    stream = b"BT /F1 12 Tf 30 100 Td (The emergency evacuation code for Project Auroral is cobalt kestrel.) Tj ET"
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 300]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>",
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        b"<</Length %d>>\nstream\n" % len(stream) + stream + b"\nendstream",
    ]
    pdf = io.BytesIO()
    pdf.write(b"%PDF-1.4\n")
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(pdf.tell())
        pdf.write(b"%d 0 obj\n" % index + obj + b"\nendobj\n")
    xref = pdf.tell()
    pdf.write(b"xref\n0 6\n0000000000 65535 f \n")
    for offset in offsets:
        pdf.write(b"%010d 00000 n \n" % offset)
    pdf.write(b"trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n" % xref)
    return pdf.getvalue()


def office_docx():
    document = Document()
    document.add_paragraph("The field office uses vintage radio receivers.")
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


print(json.dumps({
    name: base64.b64encode(data).decode()
    for name, data in {"pdf": fact_pdf(), "docx": office_docx()}.items()
}))
