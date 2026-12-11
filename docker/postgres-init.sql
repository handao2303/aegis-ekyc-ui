-- Chạy một lần khi volume Postgres còn trống. Database aegis_ekyc do POSTGRES_DB tạo sẵn;
-- reconciliation-service có database riêng (mỗi service sở hữu dữ liệu của mình).
CREATE DATABASE aegis_rec;
