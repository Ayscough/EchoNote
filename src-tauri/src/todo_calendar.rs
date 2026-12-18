//! One explicit, all-day Calendar import. No read access to the user's calendars.
use chrono::{DateTime, NaiveDate, Utc};
use std::{
    collections::hash_map::DefaultHasher,
    hash::{Hash, Hasher},
    time::SystemTime,
};

fn event(title: &str, date: &str, task_key: &str) -> Result<String, String> {
    let day = NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(|_| "日历日期无效")?;
    if date.len() != 10 || date.starts_with("0000") || day.to_string() != date {
        return Err("日历日期无效".into());
    }
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() || title.chars().count() > 4000 || title.chars().any(char::is_control)
        || task_key.is_empty() || task_key.len() > 1024
    {
        return Err("待办内容无效".into());
    }
    // Keep the identity stable for repeated exports without exposing internal IDs.
    let mut hasher = DefaultHasher::new();
    (task_key, date).hash(&mut hasher);
    let id = hasher.finish();
    let stamp = DateTime::<Utc>::from(SystemTime::now()).format("%Y%m%dT%H%M%SZ").to_string();
    let date = day.format("%Y%m%d");
    let text = title.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,");
    let mut summary = String::from("SUMMARY:");
    let mut bytes = summary.len();
    // iCalendar folds at 75 octets, never in the middle of a UTF-8 character.
    for ch in text.chars() {
        if bytes + ch.len_utf8() > 75 {
            summary.push_str("\r\n ");
            bytes = 1;
        }
        summary.push(ch);
        bytes += ch.len_utf8();
    }
    Ok(format!(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//EchoNote//Tasks//ZH\r\n\
         BEGIN:VEVENT\r\nUID:{id:016x}@echonote.local\r\nDTSTAMP:{stamp}\r\n\
         DTSTART;VALUE=DATE:{date}\r\n{summary}\r\nTRANSP:TRANSPARENT\r\n\
         END:VEVENT\r\nEND:VCALENDAR\r\n"
    ))
}

#[tauri::command]
pub async fn add_todo_to_calendar(
    window: tauri::WebviewWindow,
    title: String,
    date: String,
    task_key: String,
) -> Result<(), String> {
    use std::{fs, io::Write, os::unix::fs::OpenOptionsExt, process::Command, time::UNIX_EPOCH};
    use tauri::Manager;

    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    let content = event(&title, &date, &task_key)?;
    let dir = window.path().app_cache_dir().map_err(|_| "无法读取应用缓存目录")?.join("calendar");
    fs::create_dir_all(&dir).map_err(|_| "无法创建日历缓存目录")?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "系统时间异常")?.as_nanos();
    let path = dir.join(format!("EchoNote-{stamp}.ics"));
    fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&path)
        .and_then(|mut file| file.write_all(content.as_bytes()))
        .map_err(|_| "无法生成日历文件")?;
    let status = Command::new("/usr/bin/open").args(["-b", "com.apple.iCal"]).arg(path)
        .status().map_err(|_| "无法启动系统日历")?;
    if !status.success() {
        return Err("无法打开 Mac 日历，请检查日历应用".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_event_is_local_all_day_and_cannot_inject_properties() {
        let content = event("讨论,开发;资料\\归档\r\nATTENDEE:test", "2028-02-29", "private-id").unwrap();
        assert!(content.contains("DTSTART;VALUE=DATE:20280229\r\n"));
        assert!(content.contains("SUMMARY:讨论\\,开发\\;资料\\\\归档 ATTENDEE:test"));
        assert!(!content.contains("\r\nATTENDEE:") && !content.contains("private-id"));
        assert!(event("任务", "2027-02-29", "id").is_err());
        assert!(event("任务", "2026-12-25\n", "id").is_err());
    }

    #[test]
    fn folded_titles_round_trip_and_have_stable_identity() {
        let title = "工作安排📅".repeat(50);
        let content = event(&title, "2027-01-01", "id").unwrap();
        assert!(content.split("\r\n").all(|line| line.len() <= 75));
        assert!(content.replace("\r\n ", "").contains(&title));
        let again = event("修改后", "2027-01-01", "id").unwrap();
        assert_eq!(content.lines().find(|s| s.starts_with("UID:")), again.lines().find(|s| s.starts_with("UID:")));
    }
}
