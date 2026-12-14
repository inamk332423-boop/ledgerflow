# Makes the sample sheets used by test/importer.test.js (several accounting programs' layouts). Run: python3 test/fixtures/make.py
import openpyxl, datetime as dt, os, zipfile
from openpyxl.styles import Font
here = os.path.dirname(os.path.abspath(__file__))
D = lambda y, m, d: dt.datetime(y, m, d)

# 1. an Odoo-like invoice report: a title, a blank line, then the table, then a total
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Customer Invoices'
ws.append(['Customer Invoices Report']); ws.append([]); ws.append(['Company: Demo Co', '', '', ''])
ws.append(['Number', 'Customer', 'Invoice Date', 'Due Date', 'Total', 'Amount Due', 'Status'])
ws.append(['INV/2026/0001', 'Al Noor Stores', D(2026, 11, 2), D(2026, 12, 2), 5000, 3500, 'Partial'])
ws.append(['INV/2026/0002', 'Gulf Packaging', D(2026, 11, 9), D(2026, 12, 9), 1250.5, 1250.5, 'Not Paid'])
ws.append(['INV/2026/0003', 'Riyadh Mart', D(2026, 11, 15), D(2026, 12, 15), 800, 0, 'Paid'])
ws.append(['Total', '', '', '', 7050.5, 4750.5, ''])
for c in ws[4]: c.font = Font(bold=True)
wb.save(here + '/odoo-invoices.xlsx')

# 2. QuickBooks-like open invoices: transaction type and open balance only
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'A_R Aging Detail'
ws.append(['Date', 'Transaction type', 'Num', 'Name', 'Due date', 'Open balance'])
ws.append(['12/01/2026', 'Invoice', '1001', 'Dammam Foods', '12/31/2026', 2200])
ws.append(['12/05/2026', 'Invoice', '1002', 'Jeddah Electronics', '01/04/2027', 910.75])
wb.save(here + '/quickbooks-open.xlsx')

# 3. an Arabic accounting sheet, Arabic-Indic digits, dd/mm/yyyy as text
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'فواتير المبيعات'
ws.append(['رقم الفاتورة', 'اسم العميل', 'التاريخ', 'تاريخ الاستحقاق', 'المبلغ', 'المدفوع', 'المتبقي'])
ws.append(['١٠١', 'مؤسسة النور', '٠٢/١١/٢٠٢٦', '٠٢/١٢/٢٠٢٦', '٥٬٠٠٠٫٥٠', '١٬٠٠٠', '٤٬٠٠٠٫٥٠'])
ws.append(['١٠٢', 'شركة الخليج', '١٠/١١/٢٠٢٦', '١٠/١٢/٢٠٢٦', '٢٫٣٠٠', '٠', '٢٫٣٠٠'])
wb.save(here + '/arabic-invoices.xlsx')

# 4. Urdu headers
wb = openpyxl.Workbook(); ws = wb.active
ws.append(['انوائس نمبر', 'کلائنٹ', 'تاریخ', 'رقم'])
ws.append(['U-77', 'احمد ٹریڈرز', '2026-11-20', 1800])
wb.save(here + '/urdu-invoices.xlsx')

# 5. expenses
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Expenses 2026'
ws.append(['Date', 'Description', 'Category', 'Amount', 'Receipt No'])
ws.append([D(2026, 11, 3), 'Taxi to Dammam', 'Travel', 85, 'R-501'])
ws.append([D(2026, 11, 4), 'Printer paper and toner', 'Office', 240.25, 'R-502'])
ws.append([D(2026, 11, 8), 'Client lunch', 'Food', 130, ''])
wb.save(here + '/expenses.xlsx')

# 6. contacts
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Customers'
ws.append(['Customer Name', 'Mobile', 'E-mail', 'Type'])
ws.append(['Al Noor Stores', '0559876543', 'noor@example.com', 'Customer'])
ws.append(['Najd Supplies', '0501234567', 'najd@example.com', 'Vendor'])
wb.save(here + '/contacts.xlsx')

# 7. strange headers: only what is in the columns tells what they are
wb = openpyxl.Workbook(); ws = wb.active
ws.append(['Cust', 'Dt', 'Amt', 'Ref'])
ws.append(['Hamad Trading', '2026-10-01', 4100.5, 'X-1'])
ws.append(['Salem Group', '2026-10-05', 975, 'X-2'])
ws.append(['Hamad Trading', '2026-10-09', 120, 'X-3'])
wb.save(here + '/strange-headers.xlsx')

# 8. a vendor bills CSV: semicolons, European numbers, Windows-1256 would also work; UTF-8 here
open(here + '/vendor-bills.csv', 'w', encoding='utf-8').write('Bill No;Vendor;Bill Date;Due;Amount\nB-9001;Najd Supplies;05.11.2026;05.12.2026;1.234,50\nB-9002;Najd Supplies;12.11.2026;12.12.2026;300,00\n')

# 9. payments against invoices
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Payments'
ws.append(['Receipt No', 'Invoice No', 'Customer', 'Payment Date', 'Amount', 'Payment Method', 'Bank Reference'])
ws.append(['P-1', 'INV/2026/0001', 'Al Noor Stores', D(2026, 11, 20), 1000, 'Bank Transfer', 'TRX-1'])
wb.save(here + '/payments.xlsx')

# 10. old-style Windows-1256 Arabic CSV
open(here + '/arabic-windows.csv', 'wb').write('رقم الفاتورة,اسم العميل,المبلغ,التاريخ\n501,مؤسسة الأمل,750,01/11/2026\n'.encode('cp1256'))

# 11. a ZIP with a sheet and the invoice scans next to it
z = zipfile.ZipFile(here + '/with-scans.zip', 'w', zipfile.ZIP_DEFLATED)
z.write(here + '/odoo-invoices.xlsx', 'invoices.xlsx')
z.writestr('scans/INV-2026-0001 scan.pdf', b'%PDF-1.4 test one')
z.writestr('scans/inv_2026_0002_gulf.pdf', b'%PDF-1.4 test two')
z.writestr('scans/random.pdf', b'%PDF-1.4 nothing')
z.close()
print('made')
