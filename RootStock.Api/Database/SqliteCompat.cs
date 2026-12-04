using System.Data;
using System.Data.Common;
using Microsoft.Data.Sqlite;

namespace MySqlConnector;

public enum MySqlDbType
{
    VarChar,
    Int32,
    DateTime,
    Decimal,
    Blob
}

public sealed class MySqlConnectionStringBuilder
{
    public string Database { get; set; } = "rootstock";
    public string ConnectionString { get; set; }

    public MySqlConnectionStringBuilder(string connectionString)
    {
        ConnectionString = connectionString;
    }
}

public sealed class MySqlConnection : DbConnection, IAsyncDisposable
{
    private readonly SqliteConnection _inner;

    public MySqlConnection(string connectionString)
    {
        if (string.IsNullOrWhiteSpace(connectionString) || connectionString.Contains("Server=") || connectionString.Contains("Port="))
        {
            connectionString = "Data Source=../rootstock.db";
        }
        _inner = new SqliteConnection(connectionString);
    }

    public override string ConnectionString
    {
        get => _inner.ConnectionString;
        set => _inner.ConnectionString = value;
    }

    public override string Database => _inner.Database;
    public override string DataSource => _inner.DataSource;
    public override string ServerVersion => _inner.ServerVersion;
    public override ConnectionState State => _inner.State;

    public override void ChangeDatabase(string databaseName) => _inner.ChangeDatabase(databaseName);
    public override void Close() => _inner.Close();
    public override void Open() => _inner.Open();
    public override Task OpenAsync(CancellationToken cancellationToken) => _inner.OpenAsync(cancellationToken);

    public new MySqlCommand CreateCommand() => new MySqlCommand(_inner.CreateCommand(), this);
    protected override DbCommand CreateDbCommand() => CreateCommand();

    public override ValueTask DisposeAsync() => _inner.DisposeAsync();
    protected override void Dispose(bool disposing)
    {
        if (disposing) _inner.Dispose();
        base.Dispose(disposing);
    }
}

public sealed class MySqlCommand : DbCommand, IAsyncDisposable
{
    private readonly SqliteCommand _inner;
    private readonly MySqlConnection _connection;
    private readonly MySqlParameterCollection _parameters;

    public MySqlCommand(SqliteCommand inner, MySqlConnection connection)
    {
        _inner = inner;
        _connection = connection;
        _parameters = new MySqlParameterCollection(inner.Parameters);
    }

    public long LastInsertedId
    {
        get
        {
            using var cmd = _inner.Connection!.CreateCommand();
            cmd.CommandText = "SELECT last_insert_rowid();";
            var result = cmd.ExecuteScalar();
            return result is long l ? l : Convert.ToInt64(result ?? 0);
        }
    }

    public override string CommandText
    {
        get => _inner.CommandText;
        set
        {
            var sql = value
                .Replace("AUTO_INCREMENT", "AUTOINCREMENT")
                .Replace("ENGINE=InnoDB", "")
                .Replace("DEFAULT CHARSET=utf8mb4", "")
                .Replace("COLLATE utf8mb4_unicode_ci", "")
                .Replace("CHARACTER SET utf8mb4", "")
                .Replace("LONGBLOB", "BLOB")
                .Replace("CURRENT_TIMESTAMP", "(datetime('now', 'localtime'))");
            _inner.CommandText = sql;
        }
    }

    public override int CommandTimeout { get => _inner.CommandTimeout; set => _inner.CommandTimeout = value; }
    public override CommandType CommandType { get => _inner.CommandType; set => _inner.CommandType = value; }
    public override bool DesignTimeVisible { get => _inner.DesignTimeVisible; set => _inner.DesignTimeVisible = value; }
    public override UpdateRowSource UpdatedRowSource { get => _inner.UpdatedRowSource; set => _inner.UpdatedRowSource = value; }

    protected override DbConnection? DbConnection { get => _connection; set => throw new NotSupportedException(); }
    protected override DbParameterCollection DbParameterCollection => _parameters;
    public new MySqlParameterCollection Parameters => _parameters;
    protected override DbTransaction? DbTransaction { get => _inner.Transaction; set => _inner.Transaction = (SqliteTransaction?)value; }

    public override void Cancel() => _inner.Cancel();
    public override int ExecuteNonQuery() => _inner.ExecuteNonQuery();
    public override Task<int> ExecuteNonQueryAsync(CancellationToken cancellationToken) => _inner.ExecuteNonQueryAsync(cancellationToken);
    public override object? ExecuteScalar() => _inner.ExecuteScalar();
    public override Task<object?> ExecuteScalarAsync(CancellationToken cancellationToken) => _inner.ExecuteScalarAsync(cancellationToken);
    public override void Prepare() => _inner.Prepare();

    public new async Task<MySqlDataReader> ExecuteReaderAsync(CancellationToken cancellationToken = default)
    {
        var reader = await _inner.ExecuteReaderAsync(cancellationToken);
        return new MySqlDataReader(reader);
    }

    protected override DbDataReader ExecuteDbDataReader(CommandBehavior behavior) => new MySqlDataReader(_inner.ExecuteReader(behavior));
    protected override async Task<DbDataReader> ExecuteDbDataReaderAsync(CommandBehavior behavior, CancellationToken cancellationToken)
    {
        var reader = await _inner.ExecuteReaderAsync(behavior, cancellationToken);
        return new MySqlDataReader(reader);
    }

    protected override DbParameter CreateDbParameter() => new MySqlParameter(_inner.CreateParameter());

    public override ValueTask DisposeAsync() => _inner.DisposeAsync();
    protected override void Dispose(bool disposing)
    {
        if (disposing) _inner.Dispose();
        base.Dispose(disposing);
    }
}

public sealed class MySqlParameter : DbParameter
{
    private readonly SqliteParameter _inner;
    public MySqlParameter(SqliteParameter inner) => _inner = inner;

    public override DbType DbType { get => _inner.DbType; set => _inner.DbType = value; }
    public override ParameterDirection Direction { get => _inner.Direction; set => _inner.Direction = value; }
    public override bool IsNullable { get => _inner.IsNullable; set => _inner.IsNullable = value; }
    public override string ParameterName { get => _inner.ParameterName; set => _inner.ParameterName = value; }
    public override string SourceColumn { get => _inner.SourceColumn; set => _inner.SourceColumn = value; }
    public override object? Value { get => _inner.Value; set => _inner.Value = value; }
    public override bool SourceColumnNullMapping { get => _inner.SourceColumnNullMapping; set => _inner.SourceColumnNullMapping = value; }
    public override int Size { get => _inner.Size; set => _inner.Size = value; }
    public override void ResetDbType() => _inner.ResetDbType();
}

public sealed class MySqlParameterCollection : DbParameterCollection
{
    private readonly SqliteParameterCollection _inner;
    public MySqlParameterCollection(SqliteParameterCollection inner) => _inner = inner;

    public override int Count => _inner.Count;
    public override object SyncRoot => _inner.SyncRoot;

    public override int Add(object value) => _inner.Add(value is MySqlParameter p ? p.Value : value);
    public MySqlParameter Add(string name, MySqlDbType type)
    {
        var p = _inner.Add(name, SqliteType.Text);
        return new MySqlParameter(p);
    }

    public MySqlParameter AddWithValue(string name, object? value)
    {
        var p = _inner.AddWithValue(name, value ?? DBNull.Value);
        return new MySqlParameter(p);
    }

    public override void Clear() => _inner.Clear();
    public override bool Contains(object value) => _inner.Contains(value);
    public override bool Contains(string value) => _inner.Contains(value);
    public override void CopyTo(Array array, int index) => _inner.CopyTo(array, index);
    public override System.Collections.IEnumerator GetEnumerator() => _inner.GetEnumerator();
    public override int IndexOf(object value) => _inner.IndexOf(value);
    public override int IndexOf(string parameterName) => _inner.IndexOf(parameterName);
    public override void Insert(int index, object value) => _inner.Insert(index, value);
    public override void Remove(object value) => _inner.Remove(value);
    public override void RemoveAt(int index) => _inner.RemoveAt(index);
    public override void RemoveAt(string parameterName) => _inner.RemoveAt(parameterName);
    protected override DbParameter GetParameter(int index) => new MySqlParameter(_inner[index]);
    protected override DbParameter GetParameter(string parameterName) => new MySqlParameter(_inner[parameterName]);
    protected override void SetParameter(int index, DbParameter value) => _inner[index] = (SqliteParameter)value;
    protected override void SetParameter(string parameterName, DbParameter value) => _inner[parameterName] = (SqliteParameter)value;
}

public sealed class MySqlDataReader : DbDataReader
{
    private readonly SqliteDataReader _inner;
    public MySqlDataReader(SqliteDataReader inner) => _inner = inner;

    public override int FieldCount => _inner.FieldCount;
    public override bool HasRows => _inner.HasRows;
    public override bool IsClosed => _inner.IsClosed;
    public override int RecordsAffected => _inner.RecordsAffected;
    public override int Depth => _inner.Depth;

    public override object this[int ordinal] => _inner[ordinal];
    public override object this[string name] => _inner[name];

    public override bool GetBoolean(int ordinal) => _inner.GetBoolean(ordinal);
    public override byte GetByte(int ordinal) => _inner.GetByte(ordinal);
    public override long GetBytes(int ordinal, long dataOffset, byte[]? buffer, int bufferOffset, int length) => _inner.GetBytes(ordinal, dataOffset, buffer, bufferOffset, length);
    public override char GetChar(int ordinal) => _inner.GetChar(ordinal);
    public override long GetChars(int ordinal, long dataOffset, char[]? buffer, int bufferOffset, int length) => _inner.GetChars(ordinal, dataOffset, buffer, bufferOffset, length);
    public override string GetDataTypeName(int ordinal) => _inner.GetDataTypeName(ordinal);
    public override DateTime GetDateTime(int ordinal) => _inner.GetDateTime(ordinal);
    public override decimal GetDecimal(int ordinal) => _inner.GetDecimal(ordinal);
    public override double GetDouble(int ordinal) => _inner.GetDouble(ordinal);
    public override Type GetFieldType(int ordinal) => _inner.GetFieldType(ordinal);
    public override float GetFloat(int ordinal) => _inner.GetFloat(ordinal);
    public override Guid GetGuid(int ordinal) => _inner.GetGuid(ordinal);
    public override short GetInt16(int ordinal) => _inner.GetInt16(ordinal);
    public override int GetInt32(int ordinal) => _inner.GetInt32(ordinal);
    public int GetInt32(string name) => _inner.GetInt32(_inner.GetOrdinal(name));
    public override long GetInt64(int ordinal) => _inner.GetInt64(ordinal);
    public override string GetName(int ordinal) => _inner.GetName(ordinal);
    public override int GetOrdinal(string name) => _inner.GetOrdinal(name);
    public override string GetString(int ordinal) => _inner.GetString(ordinal);
    public override object GetValue(int ordinal) => _inner.GetValue(ordinal);
    public override int GetValues(object[] values) => _inner.GetValues(values);
    public override bool IsDBNull(int ordinal) => _inner.IsDBNull(ordinal);
    public override bool NextResult() => _inner.NextResult();
    public override bool Read() => _inner.Read();
    public override Task<bool> ReadAsync(CancellationToken cancellationToken) => _inner.ReadAsync(cancellationToken);
    public override System.Collections.IEnumerator GetEnumerator() => _inner.GetEnumerator();
    public override void Close() => _inner.Close();
    public override Task CloseAsync() => _inner.CloseAsync();
    public override ValueTask DisposeAsync() => _inner.DisposeAsync();
    protected override void Dispose(bool disposing)
    {
        if (disposing) _inner.Dispose();
        base.Dispose(disposing);
    }
}
