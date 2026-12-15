//! Check ZIP and ZIP64 directory bounds before allocating the archive index.
use super::super::MAX_ARCHIVE_ENTRIES;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
};

const MAX_CENTRAL_DIRECTORY_BYTES: u64 = 64 * 1024 * 1024;
pub(super) const MAX_ZIP64_EXTENSIBLE_DATA_BYTES: u64 = 64 * 1024;

fn read_u16(bytes: &[u8], offset: usize) -> Result<u16, String> {
    let value = bytes
        .get(offset..offset + 2)
        .ok_or_else(|| "ZIPの中央ディレクトリー情報が不完全です".to_string())?;
    Ok(u16::from_le_bytes([value[0], value[1]]))
}

fn read_u32(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let value = bytes
        .get(offset..offset + 4)
        .ok_or_else(|| "ZIPの中央ディレクトリー情報が不完全です".to_string())?;
    Ok(u32::from_le_bytes(value.try_into().unwrap()))
}

fn read_u64(bytes: &[u8], offset: usize) -> Result<u64, String> {
    let value = bytes
        .get(offset..offset + 8)
        .ok_or_else(|| "ZIPの中央ディレクトリー情報が不完全です".to_string())?;
    Ok(u64::from_le_bytes(value.try_into().unwrap()))
}

fn read_file_range(file: &mut File, offset: u64, length: usize) -> Result<Vec<u8>, String> {
    file.seek(SeekFrom::Start(offset))
        .map_err(|error| format!("ZIPファイルの読み取り位置を変更できませんでした: {error}"))?;
    let mut bytes = vec![0; length];
    file.read_exact(&mut bytes)
        .map_err(|error| format!("ZIPファイルを読み取れませんでした: {error}"))?;
    Ok(bytes)
}

pub(super) fn find_single_eocd_candidate(file: &mut File, file_size: u64) -> Result<u64, String> {
    const EOCD_MIN_SIZE: usize = 22;
    const CHUNK_SIZE: usize = 64 * 1024;
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("ZIPファイルの読み取り位置を変更できませんでした: {error}"))?;
    let mut candidate = None;
    let mut carry = Vec::new();
    let mut consumed = 0u64;
    let mut next_scan_offset = 0u64;
    let mut chunk = vec![0u8; CHUNK_SIZE];
    loop {
        let read = file
            .read(&mut chunk)
            .map_err(|error| format!("ZIPファイルを読み取れませんでした: {error}"))?;
        if read == 0 {
            break;
        }
        let combined_start = consumed.saturating_sub(carry.len() as u64);
        let mut combined = carry;
        combined.extend_from_slice(&chunk[..read]);
        if combined.len() >= EOCD_MIN_SIZE {
            for index in 0..=combined.len() - EOCD_MIN_SIZE {
                let absolute = combined_start + index as u64;
                if absolute < next_scan_offset || !combined[index..].starts_with(b"PK\x05\x06") {
                    continue;
                }
                let comment_length = read_u16(&combined, index + 20)? as u64;
                if absolute
                    .checked_add(EOCD_MIN_SIZE as u64)
                    .and_then(|end| end.checked_add(comment_length))
                    .is_some_and(|end| end <= file_size)
                    && candidate.replace(absolute).is_some()
                {
                    return Err("ZIPファイルの終端情報が曖昧です".to_string());
                }
            }
            next_scan_offset = combined_start + (combined.len() - (EOCD_MIN_SIZE - 1)) as u64;
        }
        let carry_start = combined.len().saturating_sub(EOCD_MIN_SIZE - 1);
        carry = combined[carry_start..].to_vec();
        consumed += read as u64;
    }
    candidate.ok_or_else(|| "ZIPファイルの終端情報が見つかりません".to_string())
}

/// zip crateが中央ディレクトリー全体を解析する前に、EOCD/ZIP64 EOCDの固定長部分だけを読み、
/// エントリー数と中央ディレクトリーサイズを制限する。
pub(super) fn preflight_zip_directory(file: &mut File, file_size: u64) -> Result<(), String> {
    const EOCD_MIN_SIZE: usize = 22;
    if file_size < EOCD_MIN_SIZE as u64 {
        return Err("ZIPファイルの終端情報が見つかりません".to_string());
    }
    let eocd_absolute = find_single_eocd_candidate(file, file_size)?;
    let eocd = read_file_range(file, eocd_absolute, EOCD_MIN_SIZE)?;
    let comment_length = read_u16(&eocd, 20)? as u64;
    if eocd_absolute + EOCD_MIN_SIZE as u64 + comment_length != file_size {
        return Err("ZIPファイル終端の後ろに未解釈データがあります".to_string());
    }
    let disk_number = read_u16(&eocd, 4)?;
    let central_disk = read_u16(&eocd, 6)?;
    let entries_on_disk = read_u16(&eocd, 8)?;
    let total_entries = read_u16(&eocd, 10)?;
    if disk_number != 0 || central_disk != 0 || entries_on_disk != total_entries {
        return Err("分割ZIPには対応していません".to_string());
    }

    let central_size_32 = read_u32(&eocd, 12)?;
    let central_offset_32 = read_u32(&eocd, 16)?;
    let needs_zip64 =
        total_entries == u16::MAX || central_size_32 == u32::MAX || central_offset_32 == u32::MAX;
    let (entry_count, central_size, central_offset, directory_limit) = if needs_zip64 {
        if eocd_absolute < 20 {
            return Err("ZIP64終端情報が不完全です".to_string());
        }
        let locator = read_file_range(file, eocd_absolute - 20, 20)?;
        if !locator.starts_with(b"PK\x06\x07")
            || read_u32(&locator, 4)? != 0
            || read_u32(&locator, 16)? != 1
        {
            return Err("分割ZIPまたは不正なZIP64には対応していません".to_string());
        }
        let zip64_offset = read_u64(&locator, 8)?;
        let zip64 = read_file_range(file, zip64_offset, 56)?;
        let zip64_record_size = read_u64(&zip64, 4)?;
        let zip64_end = zip64_offset
            .checked_add(12)
            .and_then(|offset| offset.checked_add(zip64_record_size))
            .ok_or_else(|| "ZIP64終端情報の範囲が不正です".to_string())?;
        if !zip64.starts_with(b"PK\x06\x06")
            || zip64_record_size < 44
            || zip64_record_size - 44 > MAX_ZIP64_EXTENSIBLE_DATA_BYTES
            || zip64_end != eocd_absolute - 20
            || read_u32(&zip64, 16)? != 0
            || read_u32(&zip64, 20)? != 0
            || read_u64(&zip64, 24)? != read_u64(&zip64, 32)?
        {
            return Err("分割ZIPまたは不正なZIP64には対応していません".to_string());
        }
        (
            read_u64(&zip64, 32)?,
            read_u64(&zip64, 40)?,
            read_u64(&zip64, 48)?,
            zip64_offset,
        )
    } else {
        (
            total_entries as u64,
            central_size_32 as u64,
            central_offset_32 as u64,
            eocd_absolute,
        )
    };

    if entry_count > MAX_ARCHIVE_ENTRIES as u64 {
        return Err(format!(
            "ZIP内のエントリ数は{}件以下にしてください",
            MAX_ARCHIVE_ENTRIES
        ));
    }
    if central_size > MAX_CENTRAL_DIRECTORY_BYTES {
        return Err("ZIPの中央ディレクトリーが大きすぎます".to_string());
    }
    if central_offset
        .checked_add(central_size)
        .is_none_or(|end| end > file_size)
    {
        return Err("ZIPの中央ディレクトリー範囲が不正です".to_string());
    }
    let minimum_central_size = entry_count
        .checked_mul(46)
        .ok_or_else(|| "ZIPの中央ディレクトリーサイズが不正です".to_string())?;
    if central_size < minimum_central_size {
        return Err("ZIPの中央ディレクトリーサイズが不正です".to_string());
    }
    if entry_count == 0 {
        if central_size != 0 || central_offset != eocd_absolute {
            return Err("空のZIPの中央ディレクトリー位置が不正です".to_string());
        }
    } else {
        if central_offset >= eocd_absolute {
            return Err("ZIPの中央ディレクトリー位置が不正です".to_string());
        }
        let signature = read_file_range(file, central_offset, 4)?;
        if signature != b"PK\x01\x02" {
            return Err("ZIPの中央ディレクトリー署名が不正です".to_string());
        }
    }
    let directory_end = central_offset
        .checked_add(central_size)
        .ok_or_else(|| "ZIPの中央ディレクトリー範囲が不正です".to_string())?;
    if directory_end > directory_limit {
        return Err("ZIPの中央ディレクトリー終端が不正です".to_string());
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("ZIPファイルの読み取り位置を戻せませんでした: {error}"))?;
    Ok(())
}
